// Loopback Host validation prevents DNS rebinding; Sec-Fetch-Site rejects requests initiated by other websites.
// Bind writes to the database ID and canonical directory so copied libraries reject stale pages.
// Reject test cookies outside test mode so misdirected tests cannot modify the real library.
// The desktop shell sets a per-launch session cookie; with it configured, /api answers only Tincture's own window.
// Server mode (Docker) fixes the library folder and turns off features that act on the host machine.
// With a server password, /api needs the signed login cookie (server/auth.ts) and the Host check is off unless PE_ALLOWED_HOSTS
// narrows it: the cookie is bound to the real host name, so DNS rebinding gets no cookie. Writes also check Origin there,
// because browsers omit Sec-Fetch-Site on plain-HTTP LAN origins and other ports on the same host count as same-site.
// Server mode also lets only one page write at a time (server/lease.ts): library writes need the current lease token.
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants, createReadStream, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { appendFile, open, realpath, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { IMAGE_FILE_LIMIT, VIBE_TEXT_LIMIT } from '../src/lib/ref-file-limits.ts'
import { registerAgent, sameSecret } from './agent.ts'
import { registerAi } from './ai.ts'
import { readCookie, registerAuth } from './auth.ts'
import { readSettings, SESSION_COOKIE, writeSettings, type Config } from './config.ts'
import { Lease, LEASE_HEADER, LEASE_TIMES, type LeaseConn } from './lease.ts'
import { ID_RE, Library, LibraryLocked, type ImageMeta, type VersionMeta } from './library.ts'

const TEST_COOKIE = 'pe-test'
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

interface Scope {
  dir: string
  lib: Library | null
  opening: Promise<Library> | null
  lease: Lease
}

class HttpError extends Error {
  statusCode: number
  code?: string
  constructor(statusCode: number, message: string, code?: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
  }
}

function openLibrary(dir: string, status: number): Library {
  try {
    return new Library(dir)
  } catch (e) {
    if (e instanceof LibraryLocked) throw new HttpError(status, '图库文件夹已被另一个窗口使用', e.code)
    throw e
  }
}

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
}

const LINK_ICONS = ['https://www.pixiv.net', 'https://abs.twimg.com', 'https://bsky.app', 'https://www.fanbox.cc', 'https://*.patreon.com', 'https://weibo.com', 'https://www.lofter.com', 'https://www.artstation.com']

/** Blob workers and inline React/Radix styles require these CSP allowances; AI requests stay on this backend. */
export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: https://*.donmai.us ${LINK_ICONS.join(' ')}`,
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https://image.novelai.net https://*.donmai.us",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/** Library files must never execute scripts, including SVG files opened directly. */
export const FILE_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

export interface Hooks {
  reveal?: (dir: string) => unknown
}

const cookie = readCookie
const headerOf = (req: FastifyRequest, name: string) => {
  const v = req.headers[name]
  return typeof v === 'string' ? v : undefined
}

/** Origin and Host both as host[:port]; URL drops default ports and lower-cases, as browsers do for Host. */
export function sameOrigin(origin: string, host: string | undefined): boolean {
  try {
    return new URL(origin).host === (host ?? '').toLowerCase()
  } catch {
    return false
  }
}

/** Upload layout: [u32 big-endian record byte length][UTF-8 record JSON][u32 big-endian snapshot byte length][UTF-8 snapshot JSON][raw image]. */
function parseFramed(buf: Buffer): { meta: ImageMeta; doc: string; bytes: Uint8Array } {
  let at = 0
  const take = () => {
    if (at + 4 > buf.length) throw new HttpError(400, '格式不对')
    const n = buf.readUInt32BE(at)
    const s = buf.subarray(at + 4, at + 4 + n).toString('utf8')
    at += 4 + n
    return s
  }
  const json = (s: string) => {
    try {
      return JSON.parse(s) as unknown
    } catch {
      throw new HttpError(400, '格式不对')
    }
  }
  const m = (json(take()) ?? {}) as Partial<ImageMeta>
  const doc = take()
  const parsed = json(doc)
  if (!parsed || typeof parsed !== 'object') throw new HttpError(400, '快照不对')
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  if (!m.id || !ID_RE.test(m.id)) throw new HttpError(400, 'id 不对')
  const bytes = buf.subarray(at)
  const meta: ImageMeta = {
    id: m.id,
    tabId: str(m.tabId),
    ...(m.versionId && ID_RE.test(m.versionId) ? { versionId: m.versionId } : {}),
    ...(m.label && /^[a-z-]{1,40}$/.test(m.label) ? { label: m.label } : {}),
    ...(m.sourceId && ID_RE.test(m.sourceId) ? { sourceId: m.sourceId } : {}),
    batch: str(m.batch),
    index: num(m.index),
    createdAt: num(m.createdAt) || Date.now(),
    seed: num(m.seed),
    width: num(m.width),
    height: num(m.height),
    model: str(m.model),
    mime: /^image\/[a-z0-9.+-]+$/.test(str(m.mime)) ? str(m.mime) : 'application/octet-stream',
    size: bytes.byteLength,
  }
  return { meta, doc, bytes }
}

/** Fastify's types take a hop count only as a function: trust the first n hops in front of this server. */
const trustProxyOption = (v: boolean | number | string) => (typeof v === 'number' ? (_addr: string, hop: number) => hop < v : v)

export async function buildApp(config: Config, hooks: Hooks = {}) {
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 * 1024, ...(config.trustProxy !== undefined ? { trustProxy: trustProxyOption(config.trustProxy) } : {}) })
  const logFile = path.join(config.appDir, 'logs', 'server.log')
  const log = (msg: string) => {
    mkdirSync(path.dirname(logFile), { recursive: true })
    void appendFile(logFile, `${new Date().toISOString()} ${msg}\n`).catch(() => {})
  }

  const settings = config.test || config.server ? {} : readSettings(config.appDir)
  const hosts = new Set([...LOCAL_HOSTS, ...(config.allowedHosts ?? [])])
  // A password alone opens every Host name; PE_ALLOWED_HOSTS can still narrow it. Without a password only loopback names pass.
  const checkHost = config.password === undefined || !!config.allowedHosts
  const login = config.password !== undefined ? await registerAuth(app, { appDir: config.appDir, password: config.password }) : null
  const main: Scope = { dir: settings.libraryDir ?? config.defaultLibraryDir, lib: null, opening: null, lease: new Lease() }
  const tests = new Map<string, Scope>()

  function scopeOf(req: FastifyRequest): Scope {
    if (!config.test) return main
    const id = cookie(req, TEST_COOKIE) ?? 'default'
    if (!ID_RE.test(id)) throw new HttpError(400, 'cookie 不对')
    let s = tests.get(id)
    if (!s) tests.set(id, (s = { dir: path.join(config.defaultLibraryDir, id), lib: null, opening: null, lease: new Lease() }))
    return s
  }
  const defaultDirOf = (req: FastifyRequest) => (config.test ? path.join(config.defaultLibraryDir, cookie(req, TEST_COOKIE) ?? 'default') : config.defaultLibraryDir)

  async function libOf(req: FastifyRequest): Promise<Library> {
    const s = scopeOf(req)
    if (s.lib) return s.lib
    s.opening ??= (async () => {
      // A missing selected library may be on a disconnected drive; do not silently replace it with an empty folder.
      if (s.dir !== defaultDirOf(req) && !existsSync(s.dir)) throw new HttpError(503, `图库文件夹不存在：${s.dir}`)
      const lib = openLibrary(s.dir, 503)
      await lib.tidy()
      s.lib = lib
      return lib
    })().finally(() => (s.opening = null))
    return s.opening
  }

  async function writable(req: FastifyRequest): Promise<Library> {
    const lib = await libOf(req)
    if (req.headers['x-pe-library'] !== lib.writeId) throw new HttpError(409, '图库已更换', 'LIBRARY_CHANGED')
    if (config.server && !scopeOf(req).lease.valid(req.headers[LEASE_HEADER])) throw new HttpError(409, '已在另一个页面中打开', 'LEASE_LOST')
    return lib
  }

  app.addHook('onRequest', async (req, reply) => {
    // Prevent MIME sniffing from turning a stored file into executable content.
    reply.header('x-content-type-options', 'nosniff')
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') return reply.code(403).send()
    // Behind a trusted proxy req.host carries X-Forwarded-Host; otherwise it is the Host header.
    const hostHeader = config.trustProxy !== undefined ? req.host : req.headers.host
    if (checkHost && !hosts.has((hostHeader ?? '').replace(/:\d+$/, '').toLowerCase())) return reply.code(403).send()
    if (config.server && req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== undefined && !sameOrigin(req.headers.origin, hostHeader))
      return reply.code(403).send()
    if (!config.test && cookie(req, TEST_COOKIE) !== undefined) return reply.code(403).send({ message: '不是测试模式' })
    const api = /^\/api(\/|\?|$)/.test(req.url)
    // Other local processes and Windows accounts can reach 127.0.0.1; only the desktop window holds this HttpOnly cookie.
    if (config.sessionKey && api && !sameSecret(cookie(req, SESSION_COOKIE), config.sessionKey)) return reply.code(401).send({ message: 'Unauthorized' })
    if (login && api && !login.ok(req)) return reply.code(401).send({ message: 'Unauthorized', code: 'LOGIN_REQUIRED' })
  })

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500
    if (status >= 500) log(`${req.method} ${req.url} ${status} ${err.code ?? ''} ${err.stack ?? err.message}`)
    void reply.code(status).send({ message: err.message, code: err.code })
  })

  app.addContentTypeParser('application/x-pe-image', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  app.addContentTypeParser(/^image\//, { parseAs: 'buffer' }, (_req, body, done) => done(null, body))
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, body, done) => done(null, body))

  const sendFile = (reply: FastifyReply, f: { file: string; mime: string } | null) => {
    if (!f || !existsSync(f.file)) return reply.code(404).send({ message: '没有这张图' })
    return reply
      .header('content-type', f.mime)
      .header('content-length', statSync(f.file).size)
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('content-security-policy', FILE_CSP)
      .send(createReadStream(f.file))
  }

  app.get('/api/bootstrap', async (req, reply) => {
    let lib: Library
    try {
      lib = await libOf(req)
    } catch (e) {
      const err = e as Error & { statusCode?: number; code?: string }
      if (err.code !== 'LIBRARY_LOCKED') log(`bootstrap ${err.stack ?? err.message}`)
      return reply.code(503).send({ message: err.message, dir: scopeOf(req).dir, code: err.code })
    }
    reply.header('cache-control', 'no-store')
    // Only a page that is starting asks for the lease (x-pe-lease: its old token, or "new"); read-only loads do not.
    // Granted before reading the library, so the snapshot below already includes everything the previous holder wrote.
    const want = headerOf(req, LEASE_HEADER)
    const lease = config.server && want !== undefined ? await scopeOf(req).lease.open(want === 'new' ? undefined : want) : undefined
    return {
      libraryId: lib.writeId,
      dir: lib.dir,
      mode: config.server ? 'server' : 'local',
      ...(login ? { login: true } : {}),
      ...(lease === undefined ? {} : lease ? { lease } : { leaseHeld: true }),
      empty: lib.isEmpty(),
      kv: lib.kvAll(),
      imageTabs: lib.imageTabs(),
    }
  })

  // Pages probe this before the browser-tab lock: in server mode the lease replaces it. Answered in every mode, so a page
  // outside server mode (npm run dev, tests) gets a plain 'no' instead of a 404 in its console.
  app.get('/api/lease', async (req, reply) => {
    reply.header('cache-control', 'no-store')
    return config.server ? { server: true, held: scopeOf(req).lease.held() } : { server: false }
  })
  if (config.server) registerLeaseRoutes()

  function registerLeaseRoutes() {
    app.get<{ Querystring: { lease?: string } }>('/api/lease/events', async (req, reply) => {
      const lease = scopeOf(req).lease
      reply.hijack()
      reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' })
      const conn: LeaseConn = {
        send: (msg) => void reply.raw.write(`data: ${JSON.stringify(msg)}\n\n`),
        end: () => void reply.raw.end(),
      }
      const ping = setInterval(() => reply.raw.write(': ping\n\n'), LEASE_TIMES.pingMs)
      req.raw.on('close', () => {
        clearInterval(ping)
        lease.detach(conn)
      })
      if (!lease.attach(req.query.lease, conn)) clearInterval(ping)
    })

    app.post('/api/lease/claim', async (req, reply) => {
      const token = await scopeOf(req).lease.claim()
      reply.header('cache-control', 'no-store')
      return token ? { lease: token } : reply.code(409).send({ message: '已在另一个页面中打开', code: 'LEASE_TAKEN' })
    })

    app.post('/api/lease/release', async (req, reply) =>
      scopeOf(req).lease.release(req.headers[LEASE_HEADER]) ? reply.code(204).send() : reply.code(409).send({ message: '已在另一个页面中打开', code: 'LEASE_LOST' }))
  }

  app.get<{ Params: { key: string } }>('/api/kv/:key', async (req, reply) => {
    const v = (await libOf(req)).kvGet(req.params.key)
    reply.header('cache-control', 'no-store')
    return v === undefined ? reply.code(404).send({ message: '没有这个键' }) : { value: v }
  })

  app.put<{ Body: { set?: Record<string, string>; del?: string[] } }>('/api/kv', async (req, reply) => {
    const lib = await writable(req)
    const set = req.body?.set ?? {}
    const del = req.body?.del ?? []
    if (Object.values(set).some((v) => typeof v !== 'string') || !Array.isArray(del)) throw new HttpError(400, '格式不对')
    lib.kvApply(set, del)
    return reply.code(204).send()
  })

  app.get<{ Querystring: { tab?: string } }>('/api/images', async (req, reply) => {
    const lib = await libOf(req)
    await lib.checkFiles()
    return reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(lib.imagesJson(req.query.tab))
  })

  app.get<{ Params: { id: string } }>('/api/images/:id', async (req, reply) => sendFile(reply, (await libOf(req)).imageFile(req.params.id)))

  if (config.server) {
    // Paths would name files inside the server, so agents must reference library images by image_id.
    app.get('/api/agent/file', async (_req, reply) => reply.code(404).send({ message: 'Local file paths are not available in server mode; use image_id.' }))
  } else app.get<{ Querystring: { path?: string } }>('/api/agent/file', async (req, reply) => {
    const file = req.query.path
    if (typeof file !== 'string' || !path.isAbsolute(file) || file.includes('\0') ||
        (process.platform === 'win32' && !/^[a-z]:[/\\][^:]*$/i.test(file)) || /^[/\\]{2}/.test(file))
      throw new HttpError(400, 'Expected an absolute local file path.')
    const formats: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.naiv4vibe': 'application/json', '.naiv4vibebundle': 'application/json' }
    const mime = formats[path.extname(file).toLowerCase()]
    if (!mime) throw new HttpError(415, 'Unsupported reference file extension.')
    const target = await realpath(file).catch(() => { throw new HttpError(404, 'Reference file not found.') })
    if (formats[path.extname(target).toLowerCase()] !== mime || /^[/\\]{2}/.test(target)) throw new HttpError(415, 'Unsupported reference file target.')
    const handle = await open(target, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => { throw new HttpError(403, 'Cannot open reference file.') })
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) throw new HttpError(400, 'Expected a regular file.')
      if (stat.size > (mime === 'application/json' ? VIBE_TEXT_LIMIT : IMAGE_FILE_LIMIT)) throw new HttpError(413, 'Reference file is too large.')
      reply.type(mime).header('cache-control', 'no-store').header('content-security-policy', FILE_CSP)
      if (stat.size) return reply.send(handle.createReadStream({ end: stat.size - 1 }))
    } catch (e) {
      await handle.close()
      throw e
    }
    await handle.close()
    return reply.send(Buffer.alloc(0))
  })

  app.get<{ Params: { id: string } }>('/api/images/:id/path', async (req, reply) => {
    const f = (await libOf(req)).imageFile(req.params.id)
    reply.header('cache-control', 'no-store')
    return f && existsSync(f.file) ? { path: path.resolve(f.file) } : reply.code(404).send({ message: '没有这张图' })
  })

  app.post('/api/images', { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
    const lib = await writable(req)
    const { meta, doc, bytes } = parseFramed(req.body as Buffer)
    await lib.addImage(meta, doc, bytes)
    return reply.code(201).send({ id: meta.id, size: bytes.byteLength })
  })

  app.delete<{ Params: { id: string }; Querystring: { purge?: string } }>('/api/images/:id', async (req, reply) => {
    const lib = await writable(req)
    if (req.query.purge) {
      try {
        await lib.purge(req.params.id)
      } catch (e) {
        // A file held by another program stays in the trash; 423 makes the page drop this op instead of retrying it at the head of the queue.
        const code = (e as NodeJS.ErrnoException).code
        if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') throw new HttpError(423, '图片文件被占用', 'IMAGE_LOCKED')
        throw e
      }
    } else lib.softDelete(req.params.id)
    return reply.code(204).send()
  })

  app.post<{ Params: { id: string } }>('/api/images/:id/restore', async (req, reply) => {
    const lib = await writable(req)
    return lib.restore(req.params.id) ? reply.code(204).send() : reply.code(404).send({ message: '没有这张图' })
  })

  app.get<{ Querystring: { doc?: string } }>('/api/versions', async (req, reply) => {
    const lib = await libOf(req)
    if (!req.query.doc) throw new HttpError(400, '缺少 doc')
    return reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(lib.versionsJson(req.query.doc))
  })

  type VersionBody = Partial<VersionMeta> & { snapshot?: unknown }
  function parseVersion(b: VersionBody) {
    const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined)
    if (!b.id || !ID_RE.test(b.id) || typeof b.docId !== 'string' || !b.docId || !int(b.n) || (b.kind !== 'gen' && b.kind !== 'ai') || !b.snapshot || typeof b.snapshot !== 'object')
      throw new HttpError(400, '格式不对')
    const v: VersionMeta = {
      id: b.id,
      docId: b.docId,
      n: b.n!,
      kind: b.kind,
      createdAt: int(b.createdAt) || Date.now(),
      ...(typeof b.aiRequest === 'string' ? { aiRequest: b.aiRequest } : {}),
      ...(int(b.aiCount) !== undefined ? { aiCount: b.aiCount } : {}),
    }
    return { meta: v, snapshot: JSON.stringify(b.snapshot) }
  }

  app.post<{ Body: VersionBody }>('/api/versions', async (req, reply) => {
    const lib = await writable(req)
    const { meta, snapshot } = parseVersion(req.body ?? {})
    lib.addVersion(meta, snapshot)
    return reply.code(201).send({ id: meta.id })
  })

  app.get<{ Querystring: { doc?: string } }>('/api/chats', async (req, reply) => {
    const lib = await libOf(req)
    if (!req.query.doc) throw new HttpError(400, '缺少 doc')
    return reply.header('content-type', 'application/json; charset=utf-8').header('cache-control', 'no-store').send(lib.chatsJson(req.query.doc))
  })

  // Chats embed the whole document in every message, so one chat can reach many MB.
  app.post<{ Body: { id?: unknown; docId?: unknown; updatedAt?: unknown } }>('/api/chats', { bodyLimit: 64 * 1024 * 1024 }, async (req, reply) => {
    const lib = await writable(req)
    const b = req.body ?? {}
    if (typeof b.id !== 'string' || !ID_RE.test(b.id) || typeof b.docId !== 'string' || !b.docId || typeof b.updatedAt !== 'number') throw new HttpError(400, '格式不对')
    lib.putChat(b.id, b.docId, b.updatedAt, JSON.stringify(b))
    return reply.code(201).send({ id: b.id })
  })

  app.get<{ Querystring: { prefix?: string } }>('/api/assets', async (req, reply) => {
    reply.header('cache-control', 'no-store')
    return (await libOf(req)).assetKeys(req.query.prefix ?? '')
  })

  app.get<{ Params: { key: string } }>('/api/assets/:key', async (req, reply) => {
    const f = (await libOf(req)).assetFile(req.params.key)
    // Asset keys survive image replacement, so caching by key can serve stale content.
    if (!f || !existsSync(f.file)) return reply.code(404).send({ message: '没有这张图' })
    return reply.header('content-type', f.mime).header('cache-control', 'no-store').header('content-security-policy', FILE_CSP).send(createReadStream(f.file))
  })

  app.put<{ Params: { key: string } }>('/api/assets/:key', { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
    const lib = await writable(req)
    const body = req.body
    if (!Buffer.isBuffer(body)) throw new HttpError(415, '只收图片')
    await lib.putAsset(req.params.key, String(req.headers['content-type']), body)
    return reply.code(204).send()
  })

  app.delete<{ Params: { key: string } }>('/api/assets/:key', async (req, reply) => {
    await (await writable(req)).delAsset(req.params.key)
    return reply.code(204).send()
  })

  app.get('/api/library', async (req) => ({ dir: scopeOf(req).dir, defaultDir: defaultDirOf(req) }))

  // The library folder is fixed by the server's PE_LIBRARY_DIR (a mounted volume) and cannot be revealed on the viewer's machine.
  if (config.server) {
    const off = async (_req: FastifyRequest, reply: FastifyReply) => reply.code(404).send({ message: '服务器模式下不可用', code: 'SERVER_MODE' })
    app.post('/api/library', off)
    app.post('/api/library/reveal', off)
  } else registerLibraryRoutes()

  function registerLibraryRoutes() {
    app.post<{ Body: { dir?: string } }>('/api/library', async (req) => {
      const current = await writable(req)
      const s = scopeOf(req)
      const dir = await checkLibraryDir(req.body?.dir ?? '', config.test ? config.testRoot ?? config.defaultLibraryDir : undefined)
      if (s.lib !== current) throw new HttpError(409, '图库已更换', 'LIBRARY_CHANGED')
      if (path.resolve(dir) === path.resolve(s.dir)) return { dir: s.dir }
      const next = openLibrary(dir, 400)
      try {
        await next.tidy()
        if (s.lib !== current) throw new HttpError(409, '图库已更换', 'LIBRARY_CHANGED')
        if (!config.test) writeSettings(config.appDir, { ...readSettings(config.appDir), libraryDir: dir === config.defaultLibraryDir ? undefined : dir })
      } catch (error) {
        next.close()
        throw error
      }
      s.lib = next
      s.dir = dir
      current.close()
      return { dir }
    })

    app.post('/api/library/reveal', async (req) => {
      await writable(req)
      const dir = scopeOf(req).dir
      if (config.test) return { dir }
      if (hooks.reveal) await hooks.reveal(dir)
      else {
        const cmd = process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
        spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).unref()
      }
      return { dir }
    })
  }

  app.post('/api/migrate/begin', async (req) => ({ token: await (await writable(req)).beginMigration() }))

  app.post<{ Params: { token: string } }>('/api/migrate/:token/image', { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
    const lib = await writable(req)
    const { meta, doc, bytes } = parseFramed(req.body as Buffer)
    await lib.stageImage(req.params.token, meta, doc, bytes)
    return reply.code(204).send()
  })

  app.post<{ Params: { token: string }; Querystring: { key: string } }>('/api/migrate/:token/asset', { bodyLimit: 128 * 1024 * 1024 }, async (req, reply) => {
    const lib = await writable(req)
    if (!Buffer.isBuffer(req.body) || !req.query.key) throw new HttpError(400, '格式不对')
    await lib.stageAsset(req.params.token, req.query.key, String(req.headers['content-type']), req.body)
    return reply.code(204).send()
  })

  app.post<{ Params: { token: string }; Body: VersionBody }>('/api/migrate/:token/version', async (req, reply) => {
    const lib = await writable(req)
    const { meta, snapshot } = parseVersion(req.body ?? {})
    lib.stageVersion(req.params.token, meta, snapshot)
    return reply.code(204).send()
  })

  app.post<{ Params: { token: string }; Body: { kv: Record<string, string>; expect: Parameters<Library['commitMigration']>[2] } }>(
    '/api/migrate/:token/commit',
    async (req) => {
      const lib = await writable(req)
      const kv = req.body?.kv ?? {}
      if (Object.values(kv).some((v) => typeof v !== 'string')) throw new HttpError(400, '格式不对')
      return lib.commitMigration(req.params.token, kv, req.body.expect)
    },
  )

  registerAi(app)
  registerAgent(app, config.agentAuth ? { appDir: config.appDir } : null)

  if (config.test) {
    app.post<{ Body: { kv?: Record<string, string> } | null }>('/api/test/reset', async (req) => {
      const s = scopeOf(req)
      if (s.opening) await s.opening.catch(() => {})
      s.lib?.close()
      s.lib = null
      s.dir = defaultDirOf(req)
      // Requests arriving while the files are deleted must wait; reopening library.db mid-wipe fails with EBUSY on Windows.
      const dir = s.dir
      s.opening = (async () => {
        await Library.wipe(dir)
        const fresh = openLibrary(dir, 503)
        await fresh.tidy()
        s.lib = fresh
        return fresh
      })().finally(() => (s.opening = null))
      const lib = await s.opening
      if (req.body?.kv) lib.kvApply(req.body.kv, [])
      return { libraryId: lib.writeId, dir: lib.dir }
    })

    app.post('/api/test/reopen', async (req) => {
      const s = scopeOf(req)
      if (s.opening) await s.opening.catch(() => {})
      s.lib?.close()
      s.lib = null
      const lib = await libOf(req)
      return { libraryId: lib.writeId, dir: lib.dir }
    })
  }

  if (config.staticDir) {
    const root = path.resolve(config.staticDir)
    app.get('/*', async (req, reply) => {
      const rel = decodeURIComponent((req.params as { '*': string })['*'] || 'index.html')
      const file = path.resolve(root, rel)
      if (rel.startsWith('api/') || !file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) return reply.code(404).send({ message: '没有这个文件' })
      const ext = path.extname(file).toLowerCase()
      return reply
        .header('content-type', STATIC_MIME[ext] ?? 'application/octet-stream')
        .header('cache-control', rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
        .header('content-security-policy', PAGE_CSP)
        .send(createReadStream(file))
    })
  }

  // onClose runs only after in-flight requests finish, and the hijacked lease streams never do: end them (and pending
  // claims) first. No "taken" is sent, so pages reconnect to the next server process and keep their lease.
  app.addHook('preClose', async () => {
    main.lease.close()
    for (const s of tests.values()) s.lease.close()
  })

  app.addHook('onClose', async () => {
    main.lib?.close()
    for (const s of tests.values()) s.lib?.close()
  })

  return app
}

function requireTestChild(root: string, dir: string) {
  const rel = path.relative(root, dir)
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new HttpError(400, '无法写入该文件夹', 'LIBRARY_WRITE_FAILED')
}

async function checkLibraryDir(raw: string, testRoot?: string): Promise<string> {
  const dir = raw.trim().replace(/^"(.*)"$/, '$1')
  if (!dir || !path.isAbsolute(dir) || (process.platform === 'win32' && !/^([a-zA-Z]:[\\/]|\\\\)/.test(dir))) throw new HttpError(400, '请输入完整路径', 'LIBRARY_PATH_REQUIRED')
  let abs = path.resolve(dir)
  if (testRoot) requireTestChild(testRoot, abs)
  const exists = existsSync(abs)
  const parent = path.dirname(abs)
  if (!exists && !existsSync(parent)) throw new HttpError(400, '上级文件夹不存在', 'LIBRARY_PARENT_MISSING')
  if (testRoot) {
    const root = realpathSync.native(testRoot)
    const target = exists ? realpathSync.native(abs) : path.join(realpathSync.native(parent), path.basename(abs))
    requireTestChild(root, target)
    abs = path.join(testRoot, path.relative(root, target))
  }
  if (exists) {
    if (!statSync(abs).isDirectory()) throw new HttpError(400, '该路径不是文件夹', 'LIBRARY_NOT_DIRECTORY')
  } else {
    try {
      mkdirSync(abs)
    } catch {
      throw new HttpError(400, '无法在此处新建文件夹', 'LIBRARY_CREATE_FAILED')
    }
  }
  const probe = path.join(abs, `.write-test-${randomUUID()}`)
  try {
    await writeFile(probe, '', { flag: 'wx' })
    await unlink(probe)
  } catch {
    throw new HttpError(400, '无法写入该文件夹', 'LIBRARY_WRITE_FAILED')
  }
  return abs
}
