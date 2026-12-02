// Background mode (--background): Electron against an isolated test backend; the window is never shown and nothing takes focus.
// A tray icon appears while it runs. Usage: node e2e/app-background.mjs
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { execFileSync, execSync, spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import electron from 'electron'

const VITE = 5193
const base = `http://localhost:${VITE}`
const tmp = mkdtempSync(path.join(os.tmpdir(), 'pe-bg-'))
const env = { ...process.env, PE_APP_DIR: path.join(tmp, 'app'), PE_LIBRARY_DIR: path.join(tmp, 'library'), PE_PORT: String(VITE + 20000) }
const kids = []
process.on('exit', () => {
  for (const child of kids) {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) continue
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }) } catch {}
  }
})
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const dev = spawn(process.execPath, ['scripts/dev.mjs', '--test', '--port', String(VITE)], { env, stdio: 'ignore' })
kids.push(dev)
for (let i = 0; ; i++) {
  try { if ((await fetch(base)).ok) break } catch {}
  if (i > 200) throw new Error('dev server did not start')
  await wait(200)
}
const bootstrap = await fetch(`${base}/api/bootstrap`)
if (!bootstrap.ok) throw new Error(`Cannot verify the test library (HTTP ${bootstrap.status}).`)
const { dir } = await bootstrap.json()
const expected = path.join(env.PE_LIBRARY_DIR, 'default')
if (typeof dir !== 'string' || path.relative(expected, dir) !== '') {
  throw new Error(`Unexpected library at ${base}: expected ${expected}, got ${dir}.`)
}
const appEnv = { ...env, PE_DEV_URL: `${base}/` }
const app = spawn(electron, ['electron/main.ts', '--background', '--remote-debugging-port=9333'], { env: appEnv, stdio: 'ignore' })
kids.push(app)
async function evalPage(expr) {
  const list = await (await fetch('http://127.0.0.1:9333/json')).json()
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl)
  await new Promise((r) => (ws.onopen = r))
  const out = new Promise((r) => (ws.onmessage = (m) => r(JSON.parse(m.data).result?.result?.value)))
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }))
  const v = await out
  ws.close()
  return v
}

const text = (r) => r.content.map((x) => x.text).join('')
let c
const t0 = Date.now()
for (;;) {
  try {
    c = new Client({ name: 'bg-test', version: '1' })
    await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)))
    break
  } catch {
    if (Date.now() - t0 > 60_000) throw new Error('MCP never accepted')
    await wait(500)
  }
}
check(true, `MCP accepts ${((Date.now() - t0) / 1000).toFixed(1)}s after launching --background (switch was off in a fresh library)`)
const call = async (name, args = {}) => {
  const r = await c.callTool({ name, arguments: args })
  return { error: !!r.isError, text: text(r) }
}
await wait(500)
const kv = JSON.parse((await evalPage("localStorage.getItem('pe:ai')")) ?? 'null')
console.log('page', JSON.stringify(await evalPage('({ vis: document.visibilityState, w: innerWidth })')))
const tick = await evalPage('new Promise((r) => { const t = performance.now(); let n = 0; const f = () => (++n < 10 ? setTimeout(f, 50) : r(Math.round(performance.now() - t))); setTimeout(f, 50) })')
check(tick < 1500, `10 chained 50ms timers take ${tick} ms in the hidden page (throttled would be ~10 s)`)
check(kv?.state.agent.on === true, 'agent.on saved as true')
check(kv?.state.agent.mode === 'preview' && kv.state.agent.gen === 'confirm', 'confirm settings untouched (preview / confirm)')

const made = JSON.parse((await call('new_document', { title: 'bg' })).text)
const read = await call('read_document', { tab: made.tab })
const doc = JSON.parse(/## Current document\n```json\n([\s\S]*?)\n```/.exec(read.text)[1])
const sec = doc.prompt[0]
const s1 = Date.now()
const edited = await call('edit_document', { tab: made.tab, reply: { $schema: 'pe-doc-ai/2', prompt: [{ id: sec.id, tags: [...sec.tags, 'winter coat', 'scarf'] }] }, request: 'bg' })
const r = JSON.parse(edited.text)
check(!edited.error && r.applied > 0, `hidden + preview mode: edit_document applied directly (${r.applied} in ${Date.now() - s1} ms)`)
const after = JSON.parse(/## Current document\n```json\n([\s\S]*?)\n```/.exec((await call('read_document', { tab: made.tab })).text)[1])
check(after.prompt[0].tags.includes('scarf'), 'document has the new tags')

// Timer cadence inside the hidden page (throttled windows tick once a second).
const g = Date.now()
const gen = await call('generate', { tab: made.tab })
check(gen.error && /token/i.test(gen.text), `generate without token answers at once (${Date.now() - g} ms): ${gen.text.slice(0, 60)}`)

// Relaunch with --background: the second instance exits, the first keeps serving.
const second = spawn(electron, ['electron/main.ts', '--background'], { env: appEnv, stdio: 'ignore' })
const code = await new Promise((res) => { second.on('exit', res); setTimeout(() => res('timeout'), 20_000) })
check(code === 0, `second --background instance exits (${code})`)
check(!(await call('get_editor_state')).error, 'first instance still answers')

// Idle CPU of the hidden app over 20 s.
const cpu = () => Number(execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*electron*main.ts*--background*' -or $_.ParentProcessId -eq ${app.pid} } | ForEach-Object { (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).TotalProcessorTime.TotalMilliseconds } | Measure-Object -Sum).Sum"`).toString().trim())
const c0 = cpu()
await wait(20_000)
const c1 = cpu()
console.log(`idle CPU over 20 s: ${(c1 - c0).toFixed(0)} ms (${((c1 - c0) / 200).toFixed(1)}% of one core)`)

await c.close()
console.log(fails.length ? `${fails.length} failed` : 'all ok')
process.exit(fails.length ? 1 : 0)
