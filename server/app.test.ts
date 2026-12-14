import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs'
import { cp, readdir, rename, rm, stat, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp, FILE_CSP, PAGE_CSP } from './app.ts'
import type { Config } from './config.ts'
import { Library, LibraryLocked, pngSeed } from './library.ts'
import { IMAGE_FILE_LIMIT, VIBE_TEXT_LIMIT } from '../src/lib/ref-file-limits.ts'

vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, renameSync: vi.fn(fs.renameSync) }
})

vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>()
  return { ...fs, readdir: vi.fn(fs.readdir), rename: vi.fn(fs.rename), stat: vi.fn(fs.stat), unlink: vi.fn(fs.unlink) }
})

let root: string
let config: Config
let app: Awaited<ReturnType<typeof buildApp>>

beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-server-'))
  config = { port: 0, appDir: path.join(root, 'app'), defaultLibraryDir: path.join(root, '图库'), test: false }
  app = await buildApp(config)
})
afterEach(async () => {
  await app.close()
  await rm(root, { recursive: true, force: true })
})

const H = { host: '127.0.0.1:4520' }
const boot = async (headers: Record<string, string> = {}) => (await app.inject({ method: 'GET', url: '/api/bootstrap', headers: { ...H, 'x-pe-lease': 'new', ...headers } })).json()
const put = (id: string, body: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'PUT', url: '/api/kv', headers: { ...H, 'x-pe-library': id, ...headers }, payload: body as object })

function framed(meta: object, doc: object, bytes: Uint8Array) {
  const enc = (s: string) => {
    const b = Buffer.from(s, 'utf8')
    const n = Buffer.alloc(4)
    n.writeUInt32BE(b.length)
    return Buffer.concat([n, b])
  }
  return Buffer.concat([enc(JSON.stringify(meta)), enc(JSON.stringify(doc)), Buffer.from(bytes)])
}
const png = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7) % 256)
const meta = (id: string, extra: object = {}) => ({ id, tabId: 't_a', batch: 'b1', index: 0, createdAt: Date.UTC(2026, 9, 30, 12), seed: 42, width: 832, height: 1216, model: 'nai-diffusion-5-full', mime: 'image/webp', ...extra })
const postImage = (lib: string, id: string, bytes = png(1000), extra: object = {}) =>
  app.inject({ method: 'POST', url: '/api/images', headers: { ...H, 'x-pe-library': lib, 'content-type': 'application/x-pe-image' }, payload: framed(meta(id, extra), { meta: { title: '雨夜' } }, bytes) })

it('reads only absolute local reference files within the editor import limits', async () => {
  const get = (file: string) => app.inject({ url: '/api/agent/file', query: { path: file }, headers: H })
  for (const [ext, mime] of Object.entries({ PNG: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', naiv4vibe: 'application/json', naiv4vibebundle: 'application/json' })) {
    const file = path.join(root, `参考.${ext}`)
    writeFileSync(file, png(8))
    const res = await get(file)
    expect(res.headers['content-type']).toMatch(mime)
    expect(res.rawPayload).toEqual(Buffer.from(png(8)))
    truncateSync(file, (mime === 'application/json' ? VIBE_TEXT_LIMIT : IMAGE_FILE_LIMIT) + 1)
    expect((await get(file)).statusCode).toBe(413)
  }
  expect((await get('relative.png')).statusCode).toBe(400)
  expect((await get('https://example.com/a.jpg')).statusCode).toBe(400)
  expect((await get(path.join(root, 'absent.webp'))).statusCode).toBe(404)
  expect((await get(path.join(root, 'secret.txt'))).statusCode).toBe(415)
  mkdirSync(path.join(root, 'dir.png'))
  expect((await get(path.join(root, 'dir.png'))).statusCode).toBeGreaterThanOrEqual(400)
})

describe('kv', () => {
  it('空库 → 写 → 启动时一次取全；中文原样', async () => {
    const b = await boot()
    expect(b).toMatchObject({ empty: true, kv: {}, imageTabs: [] })
    expect(existsSync(path.join(config.defaultLibraryDir, 'library.db'))).toBe(true)
    expect((await put(b.libraryId, { set: { 'pe:prefs': '{"标题":"芙莉莲"}', 'pe:doc:t1': '{}' } })).statusCode).toBe(204)
    expect((await put(b.libraryId, { del: ['pe:doc:t1'] })).statusCode).toBe(204)
    const b2 = await boot()
    expect(b2).toMatchObject({ libraryId: b.libraryId, empty: false, kv: { 'pe:prefs': '{"标题":"芙莉莲"}' } })
    expect(b2.kv['pe:doc:t1']).toBeUndefined()
  })

  it('库的 id 对不上（换了库 / 旧页面）→ 409，没写进去', async () => {
    const b = await boot()
    expect((await put('old-id', { set: { a: '1' } })).statusCode).toBe(409)
    expect((await put('', { set: { a: '1' } })).statusCode).toBe(409)
    expect((await boot()).kv).toEqual({})
    expect(b.empty).toBe(true)
  })

  it('别的网站发来的 / 不是本机 Host / 测试 cookie 打到普通模式 → 403', async () => {
    const b = await boot()
    expect((await put(b.libraryId, { set: { a: '1' } }, { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/bootstrap', headers: { host: 'evil.example:4520' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'GET', url: '/api/bootstrap', headers: { ...H, cookie: 'pe-test=abc' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/test/reset', headers: H })).statusCode).toBe(404)
  })
})

describe('图', () => {
  it('shares one directory scan across concurrent document histories and retries a failed scan', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'img_a')
    const list = (tab: string) => app.inject({ method: 'GET', url: `/api/images?tab=${tab}`, headers: H })
    vi.mocked(readdir).mockClear()
    const [a, b] = await Promise.all([list('t_a'), list('t_b')])
    expect(a.json()).toMatchObject([{ id: 'img_a' }])
    expect(b.json()).toEqual([])
    expect(readdir).toHaveBeenCalledOnce()
    vi.mocked(readdir).mockRejectedValueOnce(new Error('scan failed'))
    expect((await list('t_a')).statusCode).toBe(500)
    expect((await list('t_a')).statusCode).toBe(200)
  })

  it('skips a recovery candidate whose stat fails and recovers it on the next scan', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'lost')
    await postImage(libraryId, 'good')
    const dir = path.join(config.defaultLibraryDir, 'images', '2026-10')
    renameSync(path.join(dir, 'lost.webp'), path.join(dir, 'moved.webp'))
    vi.mocked(stat).mockRejectedValueOnce(new Error('stat failed'))
    const list = () => app.inject({ method: 'GET', url: '/api/images?tab=t_a', headers: H })
    const first = await list()
    expect(first.statusCode).toBe(200)
    expect(first.json().filter((x: { missing?: boolean }) => x.missing)).toMatchObject([{ id: 'lost' }])
    expect((await list()).json().some((x: { missing?: boolean }) => x.missing)).toBe(false)
  })

  it('retains locked files on purge and startup, then deletes records for absent files', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'busy')
    const headers = { ...H, 'x-pe-library': libraryId }
    const del = (suffix: string) => app.inject({ method: 'DELETE', url: '/api/images/busy' + suffix, headers })
    await del('')
    const locked = Object.assign(new Error('locked'), { code: 'EPERM' })
    vi.mocked(unlink).mockRejectedValueOnce(locked)
    expect((await del('?purge=1')).statusCode).toBe(423)
    expect((await boot()).empty).toBe(false)
    await app.close()
    app = await buildApp(config)
    vi.mocked(unlink).mockRejectedValueOnce(locked)
    expect(await boot()).toMatchObject({ empty: false, imageTabs: [] })
    unlinkSync(path.join(config.defaultLibraryDir, 'images', '2026-10', 'busy.webp'))
    expect((await del('?purge=1')).statusCode).toBe(204)
    expect((await boot()).empty).toBe(true)
  })

  it('cleans only the temporary file of a failed atomic write', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'original')
    const dir = path.join(config.defaultLibraryDir, 'images', '2026-10')
    writeFileSync(path.join(dir, 'other.tmp'), 'keep')
    vi.mocked(rename).mockRejectedValueOnce(new Error('rename failed'))
    expect((await postImage(libraryId, 'original', png(5))).statusCode).toBe(500)
    expect(readdirSync(dir).sort()).toEqual(['original.webp', 'other.tmp'])
    expect(readFileSync(path.join(dir, 'original.webp'))).toEqual(Buffer.from(png(1000)))
  })

  it('上传 → 列表（带快照）→ 原样读回；文件在 images/年-月/', async () => {
    const { libraryId } = await boot()
    const bytes = png(5000)
    expect((await postImage(libraryId, 'img_a', bytes)).statusCode).toBe(201)
    const list = (await app.inject({ method: 'GET', url: '/api/images', headers: H })).json()
    expect(list).toEqual([{ ...meta('img_a'), size: 5000, doc: { meta: { title: '雨夜' } } }])
    const file = await app.inject({ method: 'GET', url: '/api/images/img_a', headers: H })
    expect(file.headers['content-type']).toBe('image/webp')
    expect(Buffer.compare(file.rawPayload, Buffer.from(bytes))).toBe(0)
    expect(readdirSync(path.join(config.defaultLibraryDir, 'images', '2026-10'))).toEqual(['img_a.webp'])
    expect((await boot()).imageTabs).toEqual(['t_a'])
    expect((await app.inject({ method: 'GET', url: '/api/images?tab=t_b', headers: H })).json()).toEqual([])
  })

  it('/api/images/:id/path = the absolute file path; 404 for an unknown or soft-deleted image', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'img_a')
    const r = await app.inject({ method: 'GET', url: '/api/images/img_a/path', headers: H })
    expect(r.statusCode).toBe(200)
    const p = r.json().path as string
    expect(path.isAbsolute(p)).toBe(true)
    expect(p).toBe(path.resolve(config.defaultLibraryDir, 'images', '2026-10', 'img_a.webp'))
    expect(existsSync(p)).toBe(true)
    expect((await app.inject({ method: 'GET', url: '/api/images/img_x/path', headers: H })).statusCode).toBe(404)
    await app.inject({ method: 'DELETE', url: '/api/images/img_a', headers: { ...H, 'x-pe-library': libraryId } })
    expect((await app.inject({ method: 'GET', url: '/api/images/img_a/path', headers: H })).statusCode).toBe(404)
  })

  it('软删 → 看不到、能恢复；永久删除连文件一起删；软删的下次打开时清掉', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'img_a')
    await postImage(libraryId, 'img_b')
    const del = (id: string, q = '') => app.inject({ method: 'DELETE', url: `/api/images/${id}${q}`, headers: { ...H, 'x-pe-library': libraryId } })
    const ids = async () => (await app.inject({ method: 'GET', url: '/api/images', headers: H })).json().map((x: { id: string }) => x.id).sort()
    await del('img_a')
    expect(await ids()).toEqual(['img_b'])
    expect((await app.inject({ method: 'GET', url: '/api/images/img_a', headers: H })).statusCode).toBe(404)
    expect((await app.inject({ method: 'POST', url: '/api/images/img_a/restore', headers: { ...H, 'x-pe-library': libraryId } })).statusCode).toBe(204)
    expect(await ids()).toEqual(['img_a', 'img_b'])
    await del('img_b', '?purge=1')
    expect(readdirSync(path.join(config.defaultLibraryDir, 'images', '2026-10'))).toEqual(['img_a.webp'])
    await del('img_a')
    await app.close()
    app = await buildApp(config)
    await boot()
    expect(readdirSync(path.join(config.defaultLibraryDir, 'images', '2026-10'))).toEqual([])
    expect((await boot()).empty).toBe(true)
  })

  it('文件在图库文件夹里被改名 / 挪走 → 列图时按哈希认回来；真没了 → missing', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'img_a', png(3000))
    await postImage(libraryId, 'img_b', png(4000))
    await postImage(libraryId, 'img_c', png(5000))
    const dir = path.join(config.defaultLibraryDir, 'images')
    renameSync(path.join(dir, '2026-10', 'img_a.webp'), path.join(dir, '2026-10', '雨夜 s-42.webp'))
    mkdirSync(path.join(dir, '挪过'))
    renameSync(path.join(dir, '2026-10', 'img_b.webp'), path.join(dir, '挪过', 'b.webp'))
    unlinkSync(path.join(dir, '2026-10', 'img_c.webp'))
    const list = async () => (await app.inject({ method: 'GET', url: '/api/images', headers: H })).json() as { id: string; missing?: boolean }[]
    const byId = Object.fromEntries((await list()).map((x) => [x.id, x]))
    expect([byId.img_a.missing, byId.img_b.missing, byId.img_c.missing]).toEqual([undefined, undefined, true])
    const a = await app.inject({ method: 'GET', url: '/api/images/img_a', headers: H })
    expect(a.statusCode).toBe(200)
    expect(Buffer.compare(a.rawPayload, Buffer.from(png(3000)))).toBe(0)
    expect((await app.inject({ method: 'GET', url: '/api/images/img_b', headers: H })).statusCode).toBe(200)
    await postImage(libraryId, 'img_c', png(5000))
    expect((await list()).every((x) => !x.missing)).toBe(true)
  })

  it('之前的图没有哈希：大小一样、只有一对，PNG 里 NAI 写的 seed 对得上才认回来', async () => {
    const { libraryId } = await boot()
    const naiPng = (seed: number, pad: number) => {
      const chunk = (type: string, body: Buffer) => {
        const n = Buffer.alloc(4)
        n.writeUInt32BE(body.length)
        return Buffer.concat([n, Buffer.from(type, 'latin1'), body, Buffer.alloc(4)])
      }
      const comment = Buffer.concat([Buffer.from('Comment\0', 'latin1'), Buffer.from(JSON.stringify({ prompt: '1girl', seed }), 'utf8')])
      return Uint8Array.from(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('tEXt', comment), chunk('IDAT', Buffer.alloc(pad)), chunk('IEND', Buffer.alloc(0))]))
    }
    expect(pngSeed(naiPng(42, 10))).toBe(42)
    expect(pngSeed(png(100))).toBeUndefined()
    await postImage(libraryId, 'img_p', naiPng(42, 900), { mime: 'image/png' })
    await postImage(libraryId, 'img_q', naiPng(42, 1900), { mime: 'image/png' })
    await app.close()
    const lib = new Library(config.defaultLibraryDir)
    lib.db.prepare('UPDATE images SET hash = NULL').run()
    lib.close()
    app = await buildApp(config)
    const dir = path.join(config.defaultLibraryDir, 'images', '2026-10')
    renameSync(path.join(dir, 'img_p.png'), path.join(dir, 'p 改名.png'))
    unlinkSync(path.join(dir, 'img_q.png'))
    writeFileSync(path.join(dir, 'q 别的图.png'), naiPng(7, 1900))
    const byId = Object.fromEntries(((await app.inject({ method: 'GET', url: '/api/images', headers: H })).json() as { id: string; missing?: boolean }[]).map((x) => [x.id, x]))
    expect(byId.img_p.missing).toBeUndefined()
    expect(byId.img_q.missing).toBe(true)
  })

  it('id 带路径 / 快照不是 JSON → 400，不写文件', async () => {
    const { libraryId } = await boot()
    expect((await postImage(libraryId, '../evil')).statusCode).toBe(400)
    const bad = Buffer.concat([framed(meta('img_c'), {}, png(10)).subarray(0, 4), Buffer.from('{oops')])
    expect((await app.inject({ method: 'POST', url: '/api/images', headers: { ...H, 'x-pe-library': libraryId, 'content-type': 'application/x-pe-image' }, payload: bad })).statusCode).toBe(400)
    expect(existsSync(path.join(config.defaultLibraryDir, 'images'))).toBe(false)
  })
})

describe('配图', () => {
  it('存 → 按前缀列 → 读 → 换图（旧文件删掉）→ 删', async () => {
    const { libraryId } = await boot()
    const putA = (key: string, bytes: Uint8Array) => app.inject({ method: 'PUT', url: `/api/assets/${encodeURIComponent(key)}`, headers: { ...H, 'x-pe-library': libraryId, 'content-type': 'image/webp' }, payload: Buffer.from(bytes) })
    expect((await putA('tpl-img:abc', png(300))).statusCode).toBe(204)
    expect((await putA('artist-img:ningen mame', png(200))).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: '/api/assets?prefix=tpl-img:', headers: H })).json()).toEqual(['tpl-img:abc'])
    expect((await app.inject({ method: 'GET', url: `/api/assets/${encodeURIComponent('artist-img:ningen mame')}`, headers: H })).rawPayload.length).toBe(200)
    await putA('tpl-img:abc', png(400))
    expect(readdirSync(path.join(config.defaultLibraryDir, 'assets'))).toHaveLength(2)
    expect((await app.inject({ method: 'GET', url: '/api/assets/tpl-img%3Aabc', headers: H })).rawPayload.length).toBe(400)
    const del = () => app.inject({ method: 'DELETE', url: '/api/assets/tpl-img%3Aabc', headers: { ...H, 'x-pe-library': libraryId } })
    vi.mocked(unlink).mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EBUSY' }))
    expect((await del()).statusCode).toBe(500)
    expect((await app.inject({ method: 'GET', url: '/api/assets/tpl-img%3Aabc', headers: H })).rawPayload.length).toBe(400)
    expect((await del()).statusCode).toBe(204)
    expect((await app.inject({ method: 'GET', url: '/api/assets/tpl-img%3Aabc', headers: H })).statusCode).toBe(404)
    expect(readdirSync(path.join(config.defaultLibraryDir, 'assets'))).toHaveLength(1)
  })
  it('Vibe 的编码：二进制原样存、原样读回', async () => {
    const { libraryId } = await boot()
    const bytes = Buffer.from('demo-vibe nai-diffusion-4-5-full 0.7')
    const key = encodeURIComponent(`vibe-enc:${'a'.repeat(24)}:4-5-full:0.70`)
    const put = await app.inject({ method: 'PUT', url: `/api/assets/${key}`, headers: { ...H, 'x-pe-library': libraryId, 'content-type': 'application/octet-stream' }, payload: bytes })
    expect(put.statusCode).toBe(204)
    const got = await app.inject({ method: 'GET', url: `/api/assets/${key}`, headers: H })
    expect(got.headers['content-type']).toBe('application/octet-stream')
    expect(got.rawPayload.equals(bytes)).toBe(true)
  })
})

describe('迁移', () => {
  const begin = (lib: string) => app.inject({ method: 'POST', url: '/api/migrate/begin', headers: { ...H, 'x-pe-library': lib } })
  const stage = (lib: string, token: string, id: string, bytes: Uint8Array) =>
    app.inject({ method: 'POST', url: `/api/migrate/${token}/image`, headers: { ...H, 'x-pe-library': lib, 'content-type': 'application/x-pe-image' }, payload: framed(meta(id), { meta: { title: id } }, bytes) })
  const stageAsset = (lib: string, token: string, key: string, bytes: Uint8Array) =>
    app.inject({ method: 'POST', url: `/api/migrate/${token}/asset?key=${encodeURIComponent(key)}`, headers: { ...H, 'x-pe-library': lib, 'content-type': 'image/webp' }, payload: Buffer.from(bytes) })
  const commit = (lib: string, token: string, body: object) => app.inject({ method: 'POST', url: `/api/migrate/${token}/commit`, headers: { ...H, 'x-pe-library': lib }, payload: body })

  it.each(['versionOrphans', 'kvApply', 'counts'] as const)('keeps records and files consistent when %s fails', async (method) => {
    const lib = new Library(config.defaultLibraryDir)
    try {
      const token = await lib.beginMigration()
      await lib.stageImage(token, { ...meta('img_1'), size: 4 }, '{}', png(4))
      const file = path.join(lib.dir, 'images', '2026-10', 'img_1.webp')
      vi.spyOn(lib, method).mockImplementationOnce(() => { throw new Error('injected failure') })
      await expect(lib.commitMigration(token, { test: 'ok' }, { images: 1, imageBytes: 4, assets: 0, assetBytes: 0 })).rejects.toThrow('injected failure')
      const committed = method === 'counts'
      expect(lib.imageFile('img_1') !== null).toBe(committed)
      expect(lib.kvGet('test')).toBe(committed ? 'ok' : undefined)
      expect(existsSync(file)).toBe(committed)
    } finally {
      lib.close()
    }
  })

  it('rolls back staged versions and preserves a pre-existing file with the same image name', async () => {
    const lib = new Library(config.defaultLibraryDir)
    try {
      const token = await lib.beginMigration()
      await lib.stageImage(token, { ...meta('img_1'), size: 4 }, '{}', png(4))
      lib.stageVersion(token, { id: 'v1', docId: 'doc', n: 1, kind: 'ai', createdAt: 1 }, '{}')
      const dir = path.join(lib.dir, 'images', '2026-10')
      mkdirSync(dir, { recursive: true })
      const file = path.join(dir, 'img_1.webp')
      writeFileSync(file, 'keep')
      vi.spyOn(lib, 'versionOrphans').mockImplementationOnce(() => { throw new Error('version failure') })
      await expect(lib.commitMigration(token, {}, { images: 1, imageBytes: 4, assets: 0, assetBytes: 0, versions: 1 })).rejects.toThrow('version failure')
      expect(JSON.parse(lib.versionsJson('doc'))).toEqual([])
      expect(lib.imageFile('img_1')).toBeNull()
      expect(readdirSync(dir)).toEqual(['img_1.webp'])
      expect(readFileSync(file, 'utf8')).toBe('keep')
    } finally {
      lib.close()
    }
  })

  it('preserves an unregistered staging folder through open, interrupted migration and commit', async () => {
    const foreign = path.join(config.defaultLibraryDir, '.migrating')
    mkdirSync(foreign, { recursive: true })
    writeFileSync(path.join(foreign, 'foo'), 'keep')
    const { libraryId } = await boot()
    expect(readFileSync(path.join(foreign, 'foo'), 'utf8')).toBe('keep')
    const first = (await begin(libraryId)).json().token
    await stage(libraryId, first, 'img_1', png(3))
    await app.close()
    app = await buildApp(config)
    await boot()
    expect(readdirSync(config.defaultLibraryDir).filter((f) => f.startsWith('.migrating'))).toEqual(['.migrating'])
    const token = (await begin(libraryId)).json().token
    expect((await commit(libraryId, token, { kv: {}, expect: { images: 0, imageBytes: 0, assets: 0, assetBytes: 0 } })).statusCode).toBe(200)
    expect(readFileSync(path.join(foreign, 'foo'), 'utf8')).toBe('keep')
    expect(readdirSync(config.defaultLibraryDir).filter((f) => f.startsWith('.migrating'))).toEqual(['.migrating'])
  })

  it('空库：暂存 → 核对 → 一次写进去；之后库不是空的，不能再迁', async () => {
    const { libraryId } = await boot()
    const { token } = (await begin(libraryId)).json()
    await stage(libraryId, token, 'img_1', png(1200))
    await stage(libraryId, token, 'img_2', png(800))
    await stageAsset(libraryId, token, 'tpl-img:x', png(50))
    expect((await boot()).empty).toBe(true)
    const kv = { 'pe:tabs': '{"state":{}}', 'pe:prefs': '{"中":"文"}' }
    const res = await commit(libraryId, token, { kv, expect: { images: 2, imageBytes: 2000, assets: 1, assetBytes: 50 } })
    expect(res.json()).toEqual({ kv: 2, kvBytes: Buffer.byteLength(Object.values(kv).join('')), images: 2, imageBytes: 2000, assets: 1, assetBytes: 50 })
    const b = await boot()
    expect(b).toMatchObject({ empty: false, kv, imageTabs: ['t_a'] })
    expect(existsSync(path.join(config.defaultLibraryDir, '.migrating'))).toBe(false)
    expect((await begin(libraryId)).statusCode).toBe(409)
  })

  it('条数 / 大小对不上 → 整个作废：库还是空的、文件不留；下次从头来能成', async () => {
    const { libraryId } = await boot()
    const { token } = (await begin(libraryId)).json()
    await stage(libraryId, token, 'img_1', png(1200))
    const bad = await commit(libraryId, token, { kv: { a: '1' }, expect: { images: 2, imageBytes: 2400, assets: 0, assetBytes: 0 } })
    expect(bad.statusCode).toBe(500)
    expect((await boot()).empty).toBe(true)
    expect(existsSync(path.join(config.defaultLibraryDir, 'images'))).toBe(false)
    expect(existsSync(path.join(config.defaultLibraryDir, '.migrating'))).toBe(false)
    expect((await stage(libraryId, token, 'img_9', png(1))).statusCode).toBe(404)
    const t2 = (await begin(libraryId)).json().token
    await stage(libraryId, t2, 'img_1', png(10))
    const t3 = (await begin(libraryId)).json().token
    await stage(libraryId, t3, 'img_1', png(1200))
    expect((await commit(libraryId, t3, { kv: {}, expect: { images: 1, imageBytes: 1200, assets: 0, assetBytes: 0 } })).json()).toMatchObject({ images: 1, imageBytes: 1200 })
    expect(readdirSync(path.join(config.defaultLibraryDir, '.migrating', '..', 'images', '2026-10'))).toEqual(['img_1.webp'])
  })
})

describe('图库文件夹', () => {
  const change = (lib: string, dir: string) => app.inject({ method: 'POST', url: '/api/library', headers: { ...H, 'x-pe-library': lib }, payload: { dir } })

  it('binds writes and migration requests to the folder even after copying the whole database', async () => {
    const original = await boot()
    await app.close()
    const copy = path.join(root, '副本')
    await cp(original.dir, copy, { recursive: true })
    app = await buildApp(config)
    expect((await boot()).libraryId).toBe(original.libraryId)
    expect((await change(original.libraryId, copy)).statusCode).toBe(200)
    const duplicate = await boot()
    expect(duplicate.libraryId).not.toBe(original.libraryId)
    expect((await put(original.libraryId, { set: { x: '1' } })).statusCode).toBe(409)
    const begin = await app.inject({ method: 'POST', url: '/api/migrate/begin', headers: { ...H, 'x-pe-library': original.libraryId } })
    expect(begin.statusCode).toBe(409)
    expect((await boot()).kv).toEqual({})
    expect((await put(duplicate.libraryId, { set: { x: '2' } })).statusCode).toBe(204)
  })

  it('preserves the write identifier when the same folder is reopened through a directory alias', async () => {
    const original = await boot()
    await app.close()
    let alias = path.join(root, 'Alias')
    try {
      symlinkSync(original.dir, alias, process.platform === 'win32' ? 'junction' : 'dir')
    } catch (e) {
      // Restricted Windows runners can still exercise a case-only alias.
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e
      alias = original.dir
    }
    const lib = new Library(process.platform === 'win32' ? alias.toUpperCase() : alias)
    try {
      expect(lib.writeId).toBe(original.libraryId)
    } finally {
      lib.close()
    }
  })

  it('checks writability concurrently without changing existing files', async () => {
    const { libraryId, dir } = await boot()
    const existing = path.join(dir, `.write-test-${process.pid}`)
    writeFileSync(existing, 'keep')
    const results = await Promise.all([change(libraryId, dir), change(libraryId, dir)])
    expect(results.map((r) => r.statusCode)).toEqual([200, 200])
    expect(readdirSync(dir).filter((f) => f.startsWith('.write-test-'))).toEqual([path.basename(existing)])
    expect(readFileSync(existing, 'utf8')).toBe('keep')
  })

  it('ignores out-of-library file records during lookup, cleanup and permanent deletion', async () => {
    const dir = path.join(config.defaultLibraryDir, 'nested')
    const external = path.join(root, 'outside.txt')
    writeFileSync(external, 'keep')
    const lib = new Library(dir)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const stored = '../../outside.txt'
      for (const id of ['live', 'deleted']) await lib.addImage({ ...meta(id), size: 1 }, '{}', png(1))
      lib.db.prepare('UPDATE images SET file = ?').run(stored)
      await lib.putAsset('tpl-img:k', 'image/png', png(1))
      lib.db.prepare('UPDATE assets SET file = ?').run(stored)
      lib.softDelete('deleted')
      await lib.tidy()
      expect(await lib.checkFiles()).toMatchObject({ relinked: 0, missing: 1 })
      expect(lib.imageFile('live')).toBeNull()
      expect(lib.assetFile('tpl-img:k')).toBeNull()
      await lib.purge('live')
      await lib.delAsset('tpl-img:k')
      expect(lib.isEmpty()).toBe(true)
      expect(lib.restore('deleted')).toBe(false)
      expect(readFileSync(external, 'utf8')).toBe('keep')
      expect(warn).toHaveBeenCalledTimes(1)
    } finally {
      warn.mockRestore()
      lib.close()
    }
  })

  it('换文件夹：校验路径；换成功 = 换一个库（不复制），记进 settings.json；重启后照旧', async () => {
    const { libraryId } = await boot()
    await put(libraryId, { set: { 'pe:prefs': '1' } })
    expect((await change(libraryId, 'relative\\dir')).json().message).toBe('请输入完整路径')
    expect((await change(libraryId, path.join(root, 'no', 'such'))).json().message).toBe('上级文件夹不存在')
    writeFileSync(path.join(root, 'file.txt'), '')
    expect((await change(libraryId, path.join(root, 'file.txt'))).json().message).toBe('该路径不是文件夹')
    const other = path.join(root, '另一个库')
    expect((await change(libraryId, `"${other}"`)).json()).toEqual({ dir: other })
    const b = await boot()
    expect(b).toMatchObject({ dir: other, empty: true, kv: {} })
    expect(b.libraryId).not.toBe(libraryId)
    expect(JSON.parse(readFileSync(path.join(config.appDir, 'settings.json'), 'utf8'))).toEqual({ libraryDir: other })
    expect((await put(libraryId, { set: { x: '1' } })).statusCode).toBe(409)
    await app.close()
    app = await buildApp(config)
    expect((await boot()).dir).toBe(other)
    expect((await change((await boot()).libraryId, config.defaultLibraryDir)).statusCode).toBe(200)
    expect((await boot()).kv).toEqual({ 'pe:prefs': '1' })
    expect(JSON.parse(readFileSync(path.join(config.appDir, 'settings.json'), 'utf8'))).toEqual({})
  })

  it('换过的文件夹不见了：不自己建，启动报 503（带路径）', async () => {
    const gone = path.join(root, '拔掉的盘')
    await app.close()
    mkdirSync(config.appDir, { recursive: true })
    writeFileSync(path.join(config.appDir, 'settings.json'), JSON.stringify({ libraryDir: gone }))
    app = await buildApp(config)
    const r = await app.inject({ method: 'GET', url: '/api/bootstrap', headers: H })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toMatchObject({ dir: gone })
    expect(existsSync(gone)).toBe(false)
  })

  it('keeps the selected library writable and releases the candidate when saving settings fails', async () => {
    const first = await boot()
    const selected = path.join(root, 'selected')
    expect((await change(first.libraryId, selected)).statusCode).toBe(200)
    const current = await boot()
    const file = path.join(config.appDir, 'settings.json')
    const saved = readFileSync(file, 'utf8')
    const candidate = path.join(root, 'candidate')
    vi.mocked(renameSync).mockImplementationOnce(() => { throw new Error('settings rename failed') })
    const res = await change(current.libraryId, candidate)
    expect(res.statusCode).toBe(500)
    expect(res.json().message).toBe('settings rename failed')
    expect(readFileSync(file, 'utf8')).toBe(saved)
    expect(readdirSync(config.appDir).some(name => name.endsWith('.tmp'))).toBe(false)
    expect((await put(current.libraryId, { set: { k: 'still writable' } })).statusCode).toBe(204)
    expect(await boot()).toMatchObject({ dir: selected, libraryId: current.libraryId, kv: { k: 'still writable' } })
    expect(existsSync(path.join(candidate, 'library.db'))).toBe(true)
    new Library(candidate).close()
  })

  it('allows switches only within the configured test root, including through directory links', async () => {
    await app.close()
    const testRoot = path.join(root, 'suite')
    app = await buildApp({ ...config, test: true, testRoot, defaultLibraryDir: path.join(testRoot, 'library') })
    const current = await boot()
    const outside = path.join(root, 'suite-other')
    mkdirSync(outside)
    const link = path.join(testRoot, 'link')
    const rejected = [testRoot, outside, path.join(outside, 'new')]
    try {
      symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
      rejected.push(link, path.join(link, 'new'))
    } catch (e) {
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e
    }
    for (const dir of rejected) {
      const res = await change(current.libraryId, dir)
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('LIBRARY_WRITE_FAILED')
    }
    expect(readdirSync(outside)).toEqual([])
    const other = path.join(testRoot, 'other')
    expect((await change(current.libraryId, other)).statusCode).toBe(200)
    expect(await boot()).toMatchObject({ dir: other, empty: true })
  })
})

describe('测试模式', () => {
  it('按 cookie 各用各的图库；清空只清自己的', async () => {
    await app.close()
    app = await buildApp({ ...config, test: true })
    const a = await boot({ cookie: 'pe-test=a' })
    const b = await boot({ cookie: 'pe-test=b' })
    expect(a.libraryId).not.toBe(b.libraryId)
    await put(a.libraryId, { set: { k: 'a' } }, { cookie: 'pe-test=a' })
    await put(b.libraryId, { set: { k: 'b' } }, { cookie: 'pe-test=b' })
    expect((await boot({ cookie: 'pe-test=a' })).kv).toEqual({ k: 'a' })
    const r = (await app.inject({ method: 'POST', url: '/api/test/reset', headers: { ...H, cookie: 'pe-test=a' }, payload: { kv: { 'pe:prefs': 'x' } } })).json()
    expect(r.libraryId).not.toBe(a.libraryId)
    expect((await boot({ cookie: 'pe-test=a' })).kv).toEqual({ 'pe:prefs': 'x' })
    expect((await boot({ cookie: 'pe-test=b' })).kv).toEqual({ k: 'b' })
    expect((await put(a.libraryId, { set: { k: 'late' } }, { cookie: 'pe-test=a' })).statusCode).toBe(409)
    expect(readdirSync(config.defaultLibraryDir).sort()).toEqual(['a', 'b'])
  })

  it('清空时同时进来的请求等清空完，不在删文件时打开图库', async () => {
    await app.close()
    app = await buildApp({ ...config, test: true })
    let resumeWipe!: () => void
    const gate = new Promise<void>(resolve => { resumeWipe = resolve })
    app.addHook('preHandler', (req, _reply, done) => {
      done()
      if (req.headers['x-test-during-wipe']) resumeWipe()
    })
    const c = { cookie: 'pe-test=a' }
    const a = await boot(c)
    await put(a.libraryId, { set: { k: 'a' } }, c)
    const wipe = Library.wipe
    const paused = vi.spyOn(Library, 'wipe').mockImplementationOnce(async dir => {
      await gate
      await wipe(dir)
    })
    try {
      const reset = app.inject({ method: 'POST', url: '/api/test/reset', headers: { ...H, ...c }, payload: { kv: { k: 'fresh' } } })
      await vi.waitFor(() => expect(paused).toHaveBeenCalledOnce())
      const during = await boot({ ...c, 'x-test-during-wipe': '1' })
      const r = await reset
      expect(r.statusCode, r.body).toBe(200)
      expect(r.json().libraryId).not.toBe(a.libraryId)
      expect(during).toMatchObject({ libraryId: r.json().libraryId, kv: { k: 'fresh' } })
    } finally {
      resumeWipe()
      paused.mockRestore()
    }
  })
})

describe('同一个图库文件夹只给一个后端用', () => {
  const holder = (dir: string) =>
    new Promise<{ kill(): Promise<void> }>((resolve, reject) => {
      const code = `import { Library } from './server/library.ts'; new Library(process.argv[1]); console.log('held'); setInterval(() => {}, 1000)`
      const kid = spawn(process.execPath, ['--input-type=module', '-e', code, dir], { stdio: ['ignore', 'pipe', 'inherit'] })
      kid.stdout.once('data', () => resolve({ kill: () => new Promise((r) => (kid.once('exit', () => r()), kid.kill())) }))
      kid.once('exit', (c) => reject(new Error(`holder exited ${c}`)))
    })

  it('同一个进程里第二次打开 → LibraryLocked；关了以后能打开', () => {
    const dir = path.join(root, '锁')
    const a = new Library(dir)
    expect(() => new Library(dir)).toThrow(LibraryLocked)
    a.close()
    new Library(dir).close()
  })

  it('另一个进程占着：启动 503 + LIBRARY_LOCKED（前端显示「图库文件夹已被另一个窗口使用」）；它退出后自动能用', async () => {
    const other = await holder(config.defaultLibraryDir)
    const r = await app.inject({ method: 'GET', url: '/api/bootstrap', headers: H })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toMatchObject({ code: 'LIBRARY_LOCKED', dir: config.defaultLibraryDir })
    expect(existsSync(path.join(config.appDir, 'logs', 'server.log'))).toBe(false)
    await other.kill()
    expect((await app.inject({ method: 'GET', url: '/api/bootstrap', headers: H })).statusCode).toBe(200)
  })

  it('换到一个被占着的文件夹 → 400，还用原来的', async () => {
    const { libraryId } = await boot()
    const busy = path.join(root, '被占着的')
    const other = await holder(busy)
    try {
      const r = await app.inject({ method: 'POST', url: '/api/library', headers: { ...H, 'x-pe-library': libraryId }, payload: { dir: busy } })
      expect(r.statusCode).toBe(400)
      expect(r.json().message).toBe('图库文件夹已被另一个窗口使用')
      expect((await boot()).libraryId).toBe(libraryId)
    } finally {
      await other.kill()
    }
  })
})

describe('程序里发前端（staticDir）', () => {
  it('/ = index.html；assets 长期缓存；出了目录、/api 下没有的都 404', async () => {
    const www = path.join(root, 'www')
    mkdirSync(path.join(www, 'assets'), { recursive: true })
    writeFileSync(path.join(www, 'index.html'), '<!doctype html>首页')
    writeFileSync(path.join(www, 'assets', 'a-1.js'), 'x')
    writeFileSync(path.join(root, 'secret.txt'), 's')
    await app.close()
    app = await buildApp({ ...config, staticDir: www })
    const get = (url: string) => app.inject({ method: 'GET', url, headers: H })
    const home = await get('/')
    expect(home.body).toBe('<!doctype html>首页')
    expect(home.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(home.headers['cache-control']).toBe('no-cache')
    expect((await get('/assets/a-1.js')).headers['cache-control']).toContain('immutable')
    expect((await get('/..%2Fsecret.txt')).statusCode).toBe(404)
    expect((await get('/api/nope')).statusCode).toBe(404)
    expect((await get('/api/library')).statusCode).toBe(200)
  })

  it('pages and their assets carry the CSP and nosniff', async () => {
    const www = path.join(root, 'www')
    mkdirSync(path.join(www, 'assets'), { recursive: true })
    writeFileSync(path.join(www, 'index.html'), '<!doctype html>')
    writeFileSync(path.join(www, 'assets', 'a-1.js'), 'x')
    await app.close()
    app = await buildApp({ ...config, staticDir: www })
    for (const url of ['/', '/assets/a-1.js']) {
      const r = await app.inject({ method: 'GET', url, headers: H })
      expect(r.headers['content-security-policy']).toBe(PAGE_CSP)
      expect(r.headers['x-content-type-options']).toBe('nosniff')
    }
    const csp = Object.fromEntries(PAGE_CSP.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]))
    expect(csp['script-src']).toEqual(["'self'"])
    expect(csp['connect-src']).toEqual(expect.arrayContaining(['https://image.novelai.net', 'https://*.donmai.us']))
    expect(csp['object-src']).toEqual(["'none'"])
  })
})

describe('nosniff + no scripts in stored files', () => {
  it('images and assets are sandboxed with nosniff; an SVG opened directly cannot run', async () => {
    const { libraryId } = await boot()
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    await postImage(libraryId, 'img_s', svg, { mime: 'image/svg+xml' })
    await app.inject({ method: 'PUT', url: '/api/assets/tpl-img%3As', headers: { ...H, 'x-pe-library': libraryId, 'content-type': 'image/svg+xml' }, payload: svg })
    for (const url of ['/api/images/img_s', '/api/assets/tpl-img%3As']) {
      const r = await app.inject({ method: 'GET', url, headers: H })
      expect(r.statusCode).toBe(200)
      expect(r.headers['content-type']).toBe('image/svg+xml')
      expect(r.headers['x-content-type-options']).toBe('nosniff')
      expect(r.headers['content-security-policy']).toBe(FILE_CSP)
    }
    expect(FILE_CSP).toContain('sandbox')
    expect(FILE_CSP).toContain("default-src 'none'")
    expect((await app.inject({ method: 'GET', url: '/api/library', headers: H })).headers['x-content-type-options']).toBe('nosniff')
    expect((await app.inject({ method: 'GET', url: '/api/images/nope', headers: H })).headers['x-content-type-options']).toBe('nosniff')
  })
})

describe('版本', () => {
  const doc = (tag: string, seed: number | null = null, n = 1) => ({
    base: { prompt: [{ id: 's1', name: '场景', chips: [{ id: 'c1', text: tag }] }], uc: [] },
    characters: [],
    settings: { model: 'nai-diffusion-4-5-full', gen: { steps: 23, seed, nSamples: n } },
    meta: { title: '雨夜' },
  })
  const postVersion = (lib: string, body: object) => app.inject({ method: 'POST', url: '/api/versions', headers: { ...H, 'x-pe-library': lib }, payload: body })
  const versions = async (docId: string) => (await app.inject({ method: 'GET', url: `/api/versions?doc=${docId}`, headers: H })).json()
  const images = async () => (await app.inject({ method: 'GET', url: '/api/images', headers: H })).json() as { id: string; versionId?: string; version?: number }[]

  it('记一版 → 按文档列出（带快照）；图带 versionId + 那一版的编号；格式不对 400；库 id 不对 409', async () => {
    const { libraryId } = await boot()
    expect((await postVersion(libraryId, { id: 'ver_1', docId: 'd_a', n: 1, kind: 'gen', createdAt: 5, snapshot: doc('rain') })).statusCode).toBe(201)
    expect((await postVersion(libraryId, { id: 'ver_2', docId: 'd_a', n: 2, kind: 'ai', createdAt: 6, snapshot: doc('snow'), aiRequest: '换成雪天', aiCount: 2 })).statusCode).toBe(201)
    expect((await postVersion(libraryId, { id: 'ver_3', docId: 'd_a', n: 3, kind: 'gen', createdAt: 7, snapshot: doc('fog') })).statusCode).toBe(201)
    expect((await postVersion(libraryId, { id: 'ver_x', docId: 'd_a', n: 0, kind: 'gen', snapshot: doc('x') })).statusCode).toBe(400)
    expect((await postVersion(libraryId, { id: 'ver_x', docId: 'd_a', n: 4, kind: 'oops', snapshot: doc('x') })).statusCode).toBe(400)
    expect((await postVersion('old', { id: 'ver_x', docId: 'd_a', n: 4, kind: 'gen', snapshot: doc('x') })).statusCode).toBe(409)
    const list = await versions('d_a')
    expect(list.map((v: { n: number }) => v.n)).toEqual([1, 2, 3])
    expect(list[1]).toMatchObject({ id: 'ver_2', kind: 'ai', aiRequest: '换成雪天', aiCount: 2, snapshot: { base: { prompt: [{ chips: [{ text: 'snow' }] }] } } })
    expect(await versions('d_none')).toEqual([])
    await postImage(libraryId, 'img_v', png(10), { tabId: 'd_a', versionId: 'ver_2' })
    expect((await images())[0]).toMatchObject({ id: 'img_v', versionId: 'ver_2', version: 2 })
  })

  it('结果图：标签、原图原样存取；格式不对的不存', async () => {
    const { libraryId } = await boot()
    await postImage(libraryId, 'img_u', png(10), { tabId: 'd_a', versionId: 'ver_2', label: 'upscale', sourceId: 'img_v' })
    await postImage(libraryId, 'img_x', png(10), { tabId: 'd_a', label: 'Bad Label!', sourceId: '../x' })
    const byId = Object.fromEntries((await images()).map((x: { id: string }) => [x.id, x]))
    expect(byId.img_u).toMatchObject({ label: 'upscale', sourceId: 'img_v' })
    expect(byId.img_x).not.toHaveProperty('label')
    expect(byId.img_x).not.toHaveProperty('sourceId')
  })

  it('老图归并成版本：按文档、时间排，内容一样（不比 seed、张数）的归到同一版（改回来也是）；导入的图不归并；重开不再归并', async () => {
    const dir = config.defaultLibraryDir
    await app.close()
    const lib = new Library(dir)
    const at = Date.UTC(2026, 9, 30, 12)
    const add = (id: string, tab: string, batch: string, t: number, d: object) =>
      lib.addImage({ id, tabId: tab, batch, index: 0, createdAt: at + t, seed: 1, width: 64, height: 64, model: 'm', mime: 'image/webp', size: 0 }, JSON.stringify(d), png(10))
    await add('i1', 't_a', 'b1', 0, doc('rain', null, 1))
    await add('i2', 't_a', 'b2', 1, doc('rain', 123, 4))
    await add('i3', 't_a', 'b3', 2, doc('snow'))
    await add('i4', 't_a', 'b4', 3, doc('rain'))
    await add('i5', 't_b', 'b5', 0, doc('rain'))
    await add('i6', 'imported', 'b6', 0, doc('rain'))
    await lib.addImage({ id: 'i7', tabId: 't_a', label: 'import', batch: 'b7', index: 0, createdAt: at + 9, seed: 0, width: 64, height: 64, model: '', mime: 'image/png', size: 0 }, JSON.stringify(doc('fog')), png(10))
    lib.close()
    app = await buildApp(config)
    await boot()
    const imgs = Object.fromEntries((await images()).map((x) => [x.id, x.version]))
    expect(imgs).toEqual({ i1: 1, i2: 1, i3: 2, i4: 1, i5: 1, i6: undefined, i7: undefined })
    expect((await versions('t_a')).map((v: { kind: string; createdAt: number }) => [v.kind, v.createdAt - at])).toEqual([
      ['gen', 0],
      ['gen', 2],
    ])
    await app.close()
    app = await buildApp(config)
    await boot()
    expect(await versions('t_a')).toHaveLength(2)
  })
})

describe('问 AI 的对话', () => {
  const post = (lib: string, body: object) => app.inject({ method: 'POST', url: '/api/chats', headers: { ...H, 'x-pe-library': lib }, payload: body })
  const chats = async (docId: string) => (await app.inject({ method: 'GET', url: `/api/chats?doc=${docId}`, headers: H })).json() as { id: string; title?: string }[]

  it('存一段 → 按文档列出（最近改过的在前，整段原样）；同 id 覆盖；格式不对 400；库 id 不对 409', async () => {
    const { libraryId } = await boot()
    const msgs = [{ id: 'm1', role: 'user', text: '背景改成太空', sent: '## Request\n背景改成太空', doc: { meta: { title: '雨夜' } } }]
    expect((await post(libraryId, { id: 'c_1', docId: 'd_a', updatedAt: 5, title: '第一段', msgs })).statusCode).toBe(201)
    expect((await post(libraryId, { id: 'c_2', docId: 'd_a', updatedAt: 9, title: '第二段', msgs: [] })).statusCode).toBe(201)
    expect((await post(libraryId, { id: 'c_3', docId: 'd_b', updatedAt: 7, title: '别的文档', msgs: [] })).statusCode).toBe(201)
    expect((await chats('d_a')).map((c) => c.title)).toEqual(['第二段', '第一段'])
    expect((await chats('d_a'))[1]).toEqual({ id: 'c_1', docId: 'd_a', updatedAt: 5, title: '第一段', msgs })
    expect((await post(libraryId, { id: 'c_1', docId: 'd_a', updatedAt: 12, title: '第一段（改）', msgs })).statusCode).toBe(201)
    expect((await chats('d_a')).map((c) => c.title)).toEqual(['第一段（改）', '第二段'])
    expect(await chats('d_none')).toEqual([])
    expect((await post(libraryId, { id: '../x', docId: 'd_a', updatedAt: 1 })).statusCode).toBe(400)
    expect((await post(libraryId, { id: 'c_4', updatedAt: 1 })).statusCode).toBe(400)
    expect((await post('old', { id: 'c_4', docId: 'd_a', updatedAt: 1 })).statusCode).toBe(409)
    expect((await app.inject({ method: 'GET', url: '/api/chats', headers: H })).statusCode).toBe(400)
  })
})

describe('server mode (Docker)', () => {
  it('without the new settings: local mode, loopback hosts only, settings.json still chooses the library', async () => {
    expect(await boot()).toMatchObject({ mode: 'local' })
    expect((await app.inject({ method: 'GET', url: '/api/library', headers: { host: 'nas.local:4520' } })).statusCode).toBe(403)
    expect((await app.inject({ method: 'POST', url: '/api/library/reveal', headers: H })).statusCode).toBe(409)
  })

  it('PE_ALLOWED_HOSTS (with a password) narrows the host names; others are still refused', async () => {
    await app.close()
    app = await buildApp({ ...config, server: true, password: 'pw', allowedHosts: ['nas.local', '192.168.1.5'] })
    const login = await app.inject({ method: 'POST', url: '/auth/login', headers: H, payload: { password: 'pw' } })
    const cookie = String(login.headers['set-cookie']).split(';')[0]
    const get = (host: string) => app.inject({ method: 'GET', url: '/api/library', headers: { host, cookie } })
    expect((await get('nas.local:4520')).statusCode).toBe(200)
    expect((await get('NAS.local')).statusCode).toBe(200)
    expect((await get('192.168.1.5:4520')).statusCode).toBe(200)
    expect((await get('127.0.0.1:4520')).statusCode).toBe(200)
    expect((await get('evil.example:4520')).statusCode).toBe(403)
  })

  it('fixes the library folder, turns off switching, reveal and local file reads, and reports mode', async () => {
    const other = path.join(root, 'other')
    mkdirSync(path.join(root, 'app'), { recursive: true })
    writeFileSync(path.join(root, 'app', 'settings.json'), JSON.stringify({ libraryDir: other }))
    await app.close()
    app = await buildApp({ ...config, server: true })
    const b = await boot()
    expect(b).toMatchObject({ mode: 'server', dir: config.defaultLibraryDir })
    const lib = b.libraryId as string
    const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, headers: { ...H, 'x-pe-library': lib }, ...(payload ? { payload } : {}) })
    for (const r of [await post('/api/library', { dir: other }), await post('/api/library/reveal')]) {
      expect(r.statusCode).toBe(404)
      expect(r.json()).toMatchObject({ code: 'SERVER_MODE' })
    }
    expect(existsSync(other)).toBe(false)
    const file = path.join(root, 'ref.png')
    writeFileSync(file, png(8))
    const read = await app.inject({ url: '/api/agent/file', query: { path: file }, headers: H })
    expect(read.statusCode).toBe(404)
    expect(read.json().message).toContain('image_id')
    const write = () => app.inject({ method: 'POST', url: '/api/images', headers: { ...H, 'x-pe-library': lib, 'x-pe-lease': b.lease, 'content-type': 'application/x-pe-image' }, payload: framed(meta('img_srv'), {}, png(100)) })
    expect((await write()).statusCode).toBe(201)
    expect((await app.inject({ url: '/api/images/img_srv', headers: H })).statusCode).toBe(200)
  })

  describe('one page writes (lease)', () => {
    beforeEach(async () => {
      await app.close()
      app = await buildApp({ ...config, server: true })
    })
    const kv = (lib: string, lease: string | undefined, v: string) => put(lib, { set: { 'pe:tabs': v } }, lease ? { 'x-pe-lease': lease } : {})

    it('bootstrap grants the first page; the next one is held; writes need the current lease', async () => {
      const a = await boot()
      expect(a.lease).toEqual(expect.any(String))
      expect((await app.inject({ url: '/api/lease', headers: H })).json()).toEqual({ server: true, held: true })
      const b = await boot()
      expect(b.lease).toBeUndefined()
      expect(b.leaseHeld).toBe(true)
      expect((await kv(a.libraryId, a.lease, '1')).statusCode).toBe(204)
      for (const lease of [undefined, 'not-the-lease']) {
        const r = await kv(a.libraryId, lease, '2')
        expect(r.statusCode).toBe(409)
        expect(r.json()).toMatchObject({ code: 'LEASE_LOST' })
      }
      // Reads are open to held pages; a read-only load does not ask for the lease.
      const read = (await app.inject({ method: 'GET', url: '/api/bootstrap', headers: H })).json()
      expect(read.kv['pe:tabs']).toBe('1')
      expect(read.lease).toBeUndefined()
      expect(read.leaseHeld).toBeUndefined()
    })

    it('a claim with no connected holder is granted at once; the old lease then gets 409', async () => {
      const a = await boot()
      const claim = await app.inject({ method: 'POST', url: '/api/lease/claim', headers: H })
      expect(claim.statusCode).toBe(200)
      const lease = claim.json().lease as string
      expect(lease).not.toBe(a.lease)
      expect((await kv(a.libraryId, a.lease, 'old')).json()).toMatchObject({ code: 'LEASE_LOST' })
      // The claimer's bootstrap resumes with the claimed token.
      const b = await boot({ 'x-pe-lease': lease })
      expect(b.lease).toBe(lease)
      expect((await kv(b.libraryId, lease, 'new')).statusCode).toBe(204)
      expect((await app.inject({ method: 'POST', url: '/api/lease/release', headers: { ...H, 'x-pe-lease': a.lease } })).statusCode).toBe(409)
      expect((await app.inject({ method: 'POST', url: '/api/lease/release', headers: { ...H, 'x-pe-lease': lease } })).statusCode).toBe(204)
    })

    it('takeover over the event stream: the holder hears "yield", writes, releases; then the claimer gets the lease', async () => {
      await app.listen({ port: 0, host: '127.0.0.1' })
      const port = (app.server.address() as { port: number }).port
      const url = (p: string) => `http://127.0.0.1:${port}${p}`
      const a = await boot()
      const stream = await fetch(url(`/api/lease/events?lease=${a.lease}`))
      const reader = stream.body!.getReader()
      const dec = new TextDecoder()
      let buf = ''
      const next = async () => {
        while (!/data: (.*)\n\n/.test(buf)) {
          const { value, done } = await reader.read()
          if (done) return 'end'
          buf += dec.decode(value)
        }
        const m = /data: (.*)\n\n/.exec(buf)!
        buf = buf.slice(m.index + m[0].length)
        return (JSON.parse(m[1]) as { type: string }).type
      }
      expect(await next()).toBe('ready')
      const claim = fetch(url('/api/lease/claim'), { method: 'POST' }).then((r) => r.json() as Promise<{ lease: string }>)
      expect(await next()).toBe('yield')
      // Still the holder: its last writes land.
      expect((await kv(a.libraryId, a.lease, 'last')).statusCode).toBe(204)
      expect((await fetch(url('/api/lease/release'), { method: 'POST', headers: { 'x-pe-lease': a.lease } })).status).toBe(204)
      const { lease } = await claim
      expect(lease).toEqual(expect.any(String))
      expect(await next()).toBe('taken')
      expect(await next()).toBe('end')
      expect((await kv(a.libraryId, a.lease, 'late')).statusCode).toBe(409)
      expect((await boot({ 'x-pe-lease': lease })).kv['pe:tabs']).toBe('last')
    })

    it('closes within a second while a page holds an open lease stream and another waits on a claim', async () => {
      await app.listen({ port: 0, host: '127.0.0.1' })
      const port = (app.server.address() as { port: number }).port
      const a = await boot()
      const stream = await fetch(`http://127.0.0.1:${port}/api/lease/events?lease=${a.lease}`)
      const reader = stream.body!.getReader()
      await reader.read()
      const claim = fetch(`http://127.0.0.1:${port}/api/lease/claim`, { method: 'POST' }).catch(() => null)
      await new Promise((r) => setTimeout(r, 50))
      const t = Date.now()
      await app.close()
      expect(Date.now() - t).toBeLessThan(1000)
      // The stream ends without "taken": the page reconnects to the next process and keeps its lease.
      let rest = ''
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done) break
        rest += new TextDecoder().decode(value)
      }
      expect(rest).not.toContain('taken')
      await claim
      app = await buildApp({ ...config, server: true })
    })

    it('desktop and dev (no server mode) have no lease and need no lease header', async () => {
      await app.close()
      app = await buildApp(config)
      const b = await boot()
      expect(b.lease).toBeUndefined()
      expect(b.leaseHeld).toBeUndefined()
      expect((await kv(b.libraryId, undefined, '1')).statusCode).toBe(204)
      // The probe still answers (a 404 would show up as a console error on every page load).
      const probe = await app.inject({ url: '/api/lease', headers: H })
      expect([probe.statusCode, probe.json()]).toEqual([200, { server: false }])
    })
  })
})
