import * as crypto from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from './app.ts'
import { LOGIN_LIMIT, readSessionSecret, samePassword, SESSION_DAYS, SessionSigner } from './auth.ts'
import { loadConfig, parseTrustProxy, readPassword, type Config } from './config.ts'

vi.mock('node:crypto', async (original) => {
  const c = await original<typeof import('node:crypto')>()
  return { ...c, timingSafeEqual: vi.fn(c.timingSafeEqual) }
})

let root: string
let config: Config
let app: Awaited<ReturnType<typeof buildApp>> | null = null

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-auth-'))
  const www = path.join(root, 'www')
  mkdirSync(www)
  writeFileSync(path.join(www, 'index.html'), '<!doctype html><title>t</title>')
  config = { port: 0, appDir: path.join(root, 'app'), defaultLibraryDir: path.join(root, 'lib'), test: false, staticDir: www }
})
afterEach(async () => {
  await app?.close()
  app = null
  await rm(root, { recursive: true, force: true })
})

const start = async (extra: Partial<Config> = {}) => {
  await app?.close()
  app = await buildApp({ ...config, ...extra })
  return app
}
const H = { host: '127.0.0.1:4520' }
const login = (password: unknown, headers: Record<string, string> = {}, remoteAddress?: string) =>
  app!.inject({ method: 'POST', url: '/auth/login', headers: { ...H, ...headers }, payload: { password }, ...(remoteAddress ? { remoteAddress } : {}) })
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]
const get = (url: string, headers: Record<string, string> = {}) => app!.inject({ method: 'GET', url, headers: { ...H, ...headers } })

describe('password check', () => {
  it('compares SHA-256 digests with timingSafeEqual, so lengths never short-circuit', () => {
    const tse = vi.mocked(crypto.timingSafeEqual)
    tse.mockClear()
    expect(samePassword('secret', 'secret')).toBe(true)
    expect(samePassword('secre', 'secret')).toBe(false)
    expect(samePassword('a much longer guess than the password', 'secret')).toBe(false)
    expect(tse).toHaveBeenCalledTimes(3)
    for (const [a, b] of tse.mock.calls) {
      expect((a as Buffer).length).toBe(32)
      expect((b as Buffer).length).toBe(32)
    }
    expect(samePassword(undefined, 'secret')).toBe(false)
    expect(samePassword(['secret'], 'secret')).toBe(false)
  })
})

describe('session cookie signing', () => {
  const secret = Buffer.alloc(32, 7)
  it('issues a cookie that verifies until it expires', () => {
    const s = new SessionSigner(secret, 'pw')
    const now = Date.UTC(2026, 11, 11)
    const v = s.issue(now)
    expect(v).toMatch(/^\d+\.[A-Za-z0-9_-]{43}$/)
    expect(s.verify(v, now)).toBe(true)
    expect(s.verify(v, now + SESSION_DAYS * 86_400_000 - 1)).toBe(true)
    expect(s.verify(v, now + SESSION_DAYS * 86_400_000)).toBe(false)
  })
  it('rejects tampering, another password, another secret and malformed values', () => {
    const s = new SessionSigner(secret, 'pw')
    const v = s.issue()
    const [exp, sig] = v.split('.')
    expect(s.verify(`${Number(exp) + 1000}.${sig}`)).toBe(false)
    expect(s.verify(`${exp}.${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`)).toBe(false)
    expect(new SessionSigner(secret, 'pw2').verify(v)).toBe(false)
    expect(new SessionSigner(Buffer.alloc(32, 8), 'pw').verify(v)).toBe(false)
    for (const bad of [undefined, '', 'x', `${exp}`, `${exp}.`, `-1.${sig}`, `${exp}.${sig}.x`]) expect(s.verify(bad)).toBe(false)
  })
  it('keeps the secret in the app folder and replaces an invalid one', () => {
    const dir = path.join(root, 'app')
    const a = readSessionSecret(dir)
    expect(a.length).toBe(32)
    expect(readSessionSecret(dir).equals(a)).toBe(true)
    writeFileSync(path.join(dir, 'session-secret'), 'garbage')
    const b = readSessionSecret(dir)
    expect(b.equals(a)).toBe(false)
    expect(readFileSync(path.join(dir, 'session-secret'), 'utf8').trim()).toBe(b.toString('base64url'))
  })
})

describe('environment', () => {
  const base = { PE_APP_DIR: path.resolve('a'), PE_LIBRARY_DIR: path.resolve('l') }
  it('reads PE_PASSWORD or PE_PASSWORD_FILE', () => {
    const files: Record<string, string> = { '/run/secrets/pw': 'from file\n', '/run/secrets/crlf': 'x\r\n', '/run/secrets/empty': '\n' }
    const read = (f: string) => files[f]
    expect(readPassword({}, read)).toBeUndefined()
    expect(readPassword({ PE_PASSWORD: '' }, read)).toBeUndefined()
    expect(readPassword({ PE_PASSWORD: ' spaced ' }, read)).toBe(' spaced ')
    expect(readPassword({ PE_PASSWORD_FILE: '/run/secrets/pw' }, read)).toBe('from file')
    expect(readPassword({ PE_PASSWORD_FILE: '/run/secrets/crlf', PE_PASSWORD: '' }, read)).toBe('x')
    expect(() => readPassword({ PE_PASSWORD_FILE: '/run/secrets/empty' }, read)).toThrow('密码文件为空')
    expect(() => readPassword({ PE_PASSWORD_FILE: '/run/secrets/pw', PE_PASSWORD: 'p' }, read)).toThrow('只能设置一个')
  })
  it('a password needs server mode; PE_ALLOWED_HOSTS / PE_TRUST_PROXY need a password', () => {
    expect(() => loadConfig({ ...base, PE_PASSWORD: 'p' })).toThrow('PE_SERVER=1')
    expect(() => loadConfig({ ...base, PE_SERVER: '1', PE_ALLOWED_HOSTS: 'nas.local' })).toThrow('只接受本机访问')
    expect(() => loadConfig({ ...base, PE_SERVER: '1', PE_TRUST_PROXY: 'true' })).toThrow('只接受本机访问')
    expect(loadConfig({ ...base, PE_SERVER: '1', PE_PASSWORD: 'p', PE_ALLOWED_HOSTS: 'nas.local', PE_TRUST_PROXY: '10.0.0.0/8' })).toMatchObject({ password: 'p', allowedHosts: ['nas.local'], trustProxy: '10.0.0.0/8' })
    const plain = loadConfig(base)
    expect(plain.password).toBeUndefined()
    expect(plain.trustProxy).toBeUndefined()
  })
  it('parses PE_TRUST_PROXY', () => {
    expect(parseTrustProxy(undefined)).toBeUndefined()
    expect(parseTrustProxy(' ')).toBeUndefined()
    expect(parseTrustProxy('true')).toBe(true)
    expect(parseTrustProxy('2')).toBe(2)
    expect(parseTrustProxy('127.0.0.1, 172.16.0.0/12')).toBe('127.0.0.1, 172.16.0.0/12')
  })
})

describe('without a password', () => {
  it('local mode is unchanged: no login routes, no Origin check, loopback hosts only', async () => {
    await start()
    expect((await login('x')).statusCode).toBe(404)
    const b = (await get('/api/bootstrap')).json()
    expect(b.mode).toBe('local')
    expect(b.login).toBeUndefined()
    const w = await app!.inject({ method: 'PUT', url: '/api/kv', headers: { ...H, origin: 'http://other.lan', 'x-pe-library': b.libraryId }, payload: { set: { a: '1' } } })
    expect(w.statusCode).toBe(204)
    expect((await get('/api/library', { host: 'nas.local' })).statusCode).toBe(403)
  })
  it('the desktop session cookie still guards /api', async () => {
    await start({ sessionKey: 'k'.repeat(43) })
    expect((await get('/api/library')).statusCode).toBe(401)
    expect((await get('/api/library', { cookie: `pe-session=${'k'.repeat(43)}` })).statusCode).toBe(200)
    expect((await login('x')).statusCode).toBe(404)
  })
  it('server mode accepts loopback Host names only and checks Origin on writes', async () => {
    await start({ server: true })
    expect((await get('/', { host: 'nas.local:4520' })).statusCode).toBe(403)
    expect((await get('/', { host: 'localhost:4520' })).statusCode).toBe(200)
    const b = (await get('/api/bootstrap', { 'x-pe-lease': 'new' })).json()
    expect(b).toMatchObject({ mode: 'server' })
    expect(b.login).toBeUndefined()
    const write = (origin?: string) => app!.inject({ method: 'PUT', url: '/api/kv', headers: { ...H, ...(origin ? { origin } : {}), 'x-pe-library': b.libraryId, 'x-pe-lease': b.lease }, payload: { set: { a: '1' } } })
    expect((await write('http://127.0.0.1:4521')).statusCode).toBe(403)
    expect((await write('null')).statusCode).toBe(403)
    expect((await write('http://127.0.0.1:4520')).statusCode).toBe(204)
    expect((await write()).statusCode).toBe(204)
    expect((await get('/api/library', { origin: 'http://127.0.0.1:4521' })).statusCode).toBe(200)
  })
})

describe('with a password', () => {
  it('/api needs the login cookie; the page, /auth and /mcp do not', async () => {
    await start({ server: true, password: 'pw', agentAuth: true })
    for (const url of ['/api/bootstrap', '/api/library', '/api/images/img_x', '/api/assets/a', '/api/agent/events']) {
      const r = await get(url)
      expect(r.statusCode, url).toBe(401)
      expect(r.json()).toMatchObject({ code: 'LOGIN_REQUIRED' })
    }
    expect((await get('/')).statusCode).toBe(200)
    const key = (await (async () => {
      const ok = await login('pw')
      return (await get('/api/agent/key', { cookie: cookieOf(ok) })).json().key as string
    })())
    const mcp = (auth?: string) => app!.inject({ method: 'POST', url: '/mcp', headers: { ...H, 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) }, payload: { jsonrpc: '2.0', id: 1, method: 'ping' } })
    expect((await mcp()).statusCode).toBe(401)
    // No page is connected, so a correct key gets 503 rather than 401: the Bearer key, not the login cookie, guards /mcp.
    expect((await mcp(`Bearer ${key}`)).statusCode).toBe(503)
  })

  it('login sets an HttpOnly, SameSite=Strict, 30-day cookie; wrong password 401; logout clears it', async () => {
    await start({ server: true, password: 'pw' })
    const bad = await login('nope')
    expect(bad.statusCode).toBe(401)
    expect(bad.json()).toMatchObject({ code: 'BAD_PASSWORD' })
    expect(bad.headers['set-cookie']).toBeUndefined()
    const ok = await login('pw')
    expect(ok.statusCode).toBe(204)
    const sc = String(ok.headers['set-cookie'])
    expect(sc).toMatch(/^pe-session=\d+\.[\w-]{43}; Path=\/; Max-Age=2592000; HttpOnly; SameSite=Strict$/)
    const cookie = cookieOf(ok)
    const b = await get('/api/bootstrap', { cookie })
    expect(b.statusCode).toBe(200)
    expect(b.json()).toMatchObject({ mode: 'server', login: true })
    const out = await app!.inject({ method: 'POST', url: '/auth/logout', headers: { ...H, cookie } })
    expect(out.statusCode).toBe(204)
    expect(String(out.headers['set-cookie'])).toMatch(/^pe-session=; Path=\/; Max-Age=0; HttpOnly; SameSite=Strict/)
  })

  it('marks the cookie Secure for an https page (Origin) or a trusted proxy (X-Forwarded-Proto)', async () => {
    await start({ server: true, password: 'pw' })
    expect(String((await login('pw', { host: 'tincture.example', origin: 'https://tincture.example' })).headers['set-cookie'])).toMatch(/; Secure$/)
    await start({ server: true, password: 'pw', trustProxy: true })
    expect(String((await login('pw', { host: 'app:4520', 'x-forwarded-host': 'tincture.example', 'x-forwarded-proto': 'https' })).headers['set-cookie'])).toMatch(/; Secure$/)
  })

  it('a cookie survives a restart but not a password change', async () => {
    await start({ server: true, password: 'pw' })
    const cookie = cookieOf(await login('pw'))
    await start({ server: true, password: 'pw' })
    expect((await get('/api/library', { cookie })).statusCode).toBe(200)
    await start({ server: true, password: 'new' })
    expect((await get('/api/library', { cookie })).statusCode).toBe(401)
  })

  it('limits login attempts per address, counting correct ones too', async () => {
    await start({ server: true, password: 'pw' })
    for (let i = 0; i < LOGIN_LIMIT.max; i++) expect((await login('nope', {}, '10.0.0.9')).statusCode).toBe(401)
    const limited = await login('pw', {}, '10.0.0.9')
    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toMatchObject({ code: 'RATE_LIMITED' })
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
    expect((await login('pw', {}, '10.0.0.10')).statusCode).toBe(204)
    // Other routes are not rate limited.
    for (let i = 0; i < LOGIN_LIMIT.max + 2; i++) expect((await get('/')).statusCode).toBe(200)
  })

  it('does not check Host unless PE_ALLOWED_HOSTS is set; still checks Origin on writes', async () => {
    await start({ server: true, password: 'pw' })
    const cookie = cookieOf(await login('pw', { host: 'nas.local:4520', origin: 'http://nas.local:4520' }))
    expect((await get('/api/library', { host: 'nas.local:4520', cookie })).statusCode).toBe(200)
    expect((await get('/api/library', { host: '192.168.1.5', cookie })).statusCode).toBe(200)
    expect((await login('pw', { host: 'nas.local:4520', origin: 'http://nas.local:8080' })).statusCode).toBe(403)
    expect((await app!.inject({ method: 'POST', url: '/auth/logout', headers: { host: 'nas.local:4520', origin: 'http://evil.example' } })).statusCode).toBe(403)
  })

  it('behind a trusted proxy, X-Forwarded-Host is the host for the allowlist and the Origin check', async () => {
    await start({ server: true, password: 'pw', trustProxy: true, allowedHosts: ['tincture.example'] })
    const via = { host: 'tincture:4520', 'x-forwarded-host': 'tincture.example', 'x-forwarded-proto': 'https' }
    expect((await login('pw', { ...via, origin: 'https://tincture.example' })).statusCode).toBe(204)
    expect((await login('pw', { ...via, 'x-forwarded-host': 'evil.example', origin: 'https://evil.example' })).statusCode).toBe(403)
    expect((await login('pw', { ...via, origin: 'https://other.example' })).statusCode).toBe(403)
  })
})

it('the secret file is only created when a password is set', async () => {
  await start({ server: true })
  expect(existsSync(path.join(config.appDir, 'session-secret'))).toBe(false)
  await start({ server: true, password: 'pw' })
  expect(existsSync(path.join(config.appDir, 'session-secret'))).toBe(true)
})
