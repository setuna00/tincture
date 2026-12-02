import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdtempSync, readFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BAD_KEY } from './agent.ts'
import { buildApp } from './app.ts'
import { readAgentKey, SESSION_COOKIE, type Config } from './config.ts'
import { fetchablePort } from './test-port.ts'

const SESSION = 'session-secret-for-tests'
const cookie = `${SESSION_COOKIE}=${SESSION}`
let root: string
let app: Awaited<ReturnType<typeof buildApp>>
let base: string

async function start(extra: Partial<Config>) {
  const port = await fetchablePort(
    async () => {
      app = await buildApp({ port: 0, appDir: path.join(root, 'app'), defaultLibraryDir: path.join(root, 'lib'), test: false, ...extra })
      return Number(new URL(await app.listen({ port: 0, host: '127.0.0.1' })).port)
    },
    () => app.close(),
  )
  base = `http://127.0.0.1:${port}`
}
beforeEach(async () => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-agent-auth-'))
  await start({ agentAuth: true, sessionKey: SESSION })
})
afterEach(async () => {
  let closed = false
  const closing = app.close().finally(() => (closed = true))
  while (!closed && app.server.listening) await new Promise((ok) => setImmediate(ok))
  app.server.closeAllConnections()
  await closing
  await rm(root, { recursive: true, force: true })
})

/** Subscribes like the desktop page (with the session cookie) and answers get_editor_state. */
async function fakePage() {
  const ctl = new AbortController()
  const res = await fetch(`${base}/api/agent/events`, { signal: ctl.signal, headers: { cookie } })
  expect(res.status).toBe(200)
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  let ready!: () => void
  const isReady = new Promise<void>((r) => (ready = r))
  void (async () => {
    let buf = ''
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ value: '', done: true }))
      if (done) return
      buf += value
      let i
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i)
        buf = buf.slice(i + 2)
        if (!line.startsWith('data: ')) continue
        const m = JSON.parse(line.slice(6))
        if (m.type === 'ready') ready()
        if (m.type === 'call')
          await fetch(`${base}/api/agent/result`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ id: m.id, ok: true, text: '{"tabs":[]}' }) })
      }
    }
  })()
  await isReady
  return { close: () => ctl.abort() }
}
const keyOf = async () => ((await (await fetch(`${base}/api/agent/key`, { headers: { cookie } })).json()) as { key: string }).key
const mcp = (headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })

it('/mcp without the key or with a wrong one: 401 with a hint, no OAuth challenge, before saying whether the page listens', async () => {
  for (const headers of [{}, { authorization: 'Bearer tc_wrong' }, { authorization: `Basic ${await keyOf()}` }] as Record<string, string>[]) {
    const r = await mcp(headers)
    expect(r.status).toBe(401)
    expect(r.headers.get('www-authenticate')).toBeNull()
    expect(((await r.json()) as { error: { message: string } }).error.message).toBe(BAD_KEY)
  }
  // With the right key and no page subscribed, the usual 503 comes back.
  expect((await mcp({ authorization: `Bearer ${await keyOf()}` })).status).toBe(503)
})

it('an MCP client with the Bearer header works; the session cookie is not needed for /mcp', async () => {
  const page = await fakePage()
  const key = await keyOf()
  const c = new Client({ name: 'auth-test', version: '1.0.0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }))
  expect((await c.listTools()).tools.length).toBeGreaterThan(0)
  const r = await c.callTool({ name: 'get_editor_state', arguments: {} })
  expect(r.isError).toBeFalsy()
  await c.close()
  const bare = new Client({ name: 'no-key', version: '1.0.0' })
  await expect(bare.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))).rejects.toThrow()
  page.close()
})

it('the key is stored in the app folder and survives a restart', async () => {
  const key = await keyOf()
  expect(key).toMatch(/^tc_[A-Za-z0-9_-]{43}$/)
  expect(readFileSync(path.join(root, 'app', 'agent-key'), 'utf8').trim()).toBe(key)
  await app.close()
  await start({ agentAuth: true, sessionKey: SESSION })
  expect(await keyOf()).toBe(key)
  expect(readAgentKey(path.join(root, 'app'))).toBe(key)
})

it('changing the key: the old one gets 401, the new one is stored and works', async () => {
  const old = await keyOf()
  const r = await fetch(`${base}/api/agent/key`, { method: 'POST', headers: { cookie } })
  const next = ((await r.json()) as { key: string }).key
  expect(next).not.toBe(old)
  expect(await keyOf()).toBe(next)
  expect(readFileSync(path.join(root, 'app', 'agent-key'), 'utf8').trim()).toBe(next)
  expect((await mcp({ authorization: `Bearer ${old}` })).status).toBe(401)
  expect((await mcp({ authorization: `Bearer ${next}` })).status).toBe(503)
})

it('with a session key, every /api request needs the cookie; the event bridge cannot be taken over', async () => {
  for (const [method, url] of [['GET', '/api/bootstrap'], ['GET', '/api/agent/key'], ['POST', '/api/agent/key'], ['GET', '/api/agent/events'], ['POST', '/api/agent/result'], ['GET', '/api/images'], ['GET', '/api/library'], ['GET', '/api?x=1']]) {
    expect((await fetch(`${base}${url}`, { method })).status, `${method} ${url}`).toBe(401)
    expect((await fetch(`${base}${url}`, { method, headers: { cookie: `${SESSION_COOKIE}=wrong` } })).status, `${method} ${url} wrong cookie`).toBe(401)
  }
  expect((await fetch(`${base}/api/bootstrap`, { headers: { cookie } })).status).toBe(200)
  // The stored key never changed through the rejected POST.
  expect(readFileSync(path.join(root, 'app', 'agent-key'), 'utf8').trim()).toBe(await keyOf())
})

it('OAuth discovery paths are plain 404s', async () => {
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server']) expect((await fetch(`${base}${p}`)).status).toBe(404)
})

it('test mode without PE_AGENT_AUTH: no key, /mcp open, /api open without a session key', async () => {
  await app.close()
  await rm(root, { recursive: true, force: true })
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-agent-auth-'))
  await start({})
  expect(await (await fetch(`${base}/api/agent/key`)).json()).toEqual({ key: null })
  expect((await fetch(`${base}/api/agent/key`, { method: 'POST' })).status).toBe(404)
  expect((await mcp()).status).toBe(503)
  expect((await fetch(`${base}/api/bootstrap`)).status).toBe(200)
})
