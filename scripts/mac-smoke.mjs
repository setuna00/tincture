// macOS package smoke test for CI (.github/workflows/release-mac.yml); needs a Mac with a logged-in desktop.
// Usage: node scripts/mac-smoke.mjs <dmg> <arm64|x64>
// 1. The dmg mounts and holds the app plus the Applications shortcut; the signature verifies (--deep --strict).
// 2. Bundle id, minimum macOS, CPU type of the app and of better-sqlite3, only en / zh_CN .lproj, fuses off.
// 3. The release app starts as shipped: it serves the page and refuses /api without the window's session.
// 4. An automation copy (inspector fuse on, re-signed ad-hoc) runs under Playwright: the page loads, /api answers
//    the window (the backend opened SQLite) and the NAI token round-trips through safeStorage (Keychain) encrypted.
// Temporary folders only; NAI requests are answered locally so nothing costs Anlas.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses'
import { _electron as electron } from '@playwright/test'
import { APP_BUNDLE_ID, KEEP_LPROJ, MIN_MACOS } from './lib/release-mac.mjs'

const [dmg, arch] = process.argv.slice(2)
if (!dmg || !['arm64', 'x64'].includes(arch)) throw new Error('用法：node scripts/mac-smoke.mjs <dmg> <arm64|x64>')
const APP_NAME = readFileSync('server/config.ts', 'utf8').match(/export const APP_NAME = '([^']+)'/)[1]
const PORT = 4591
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const step = (what) => console.log(`\n▶ ${what}`)

const root = mkdtempSync(path.join(os.tmpdir(), 'pe-mac-smoke-'))
const mount = path.join(root, 'mnt')
const app = path.join(root, `${APP_NAME}.app`)
const exe = (bundle) => path.join(bundle, 'Contents', 'MacOS', APP_NAME)
const env = (name, port) => ({ ...process.env, PE_APP_DIR: path.join(root, `${name}-app`), PE_LIBRARY_DIR: path.join(root, `${name}-library`), PE_PORT: String(port), PE_NO_FOCUS: '1' })

async function poll(what, fn, ms = 60_000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v !== undefined) return v
    if (Date.now() > end) throw new Error(`${what}：${ms / 1000} 秒没等到`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((r) => child.once('exit', r))
  child.kill('SIGTERM')
  const timer = setTimeout(() => child.kill('SIGKILL'), 20_000)
  await exited
  clearTimeout(timer)
}

try {
  step('挂载 dmg')
  mkdirSync(mount)
  sh('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, dmg])
  try {
    assert.equal(readlinkSync(path.join(mount, 'Applications')), '/Applications')
    sh('ditto', [path.join(mount, `${APP_NAME}.app`), app])
  } finally {
    sh('hdiutil', ['detach', mount])
  }

  step('签名')
  console.log(execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
  console.log(sh('codesign', ['-dv', app]).replace(/^/gm, '  '))

  step('Info.plist、CPU 类型、语言、fuses')
  const plist = (key) => sh('plutil', ['-extract', key, 'raw', path.join(app, 'Contents', 'Info.plist')])
  assert.equal(plist('CFBundleIdentifier'), APP_BUNDLE_ID)
  assert.equal(plist('LSMinimumSystemVersion'), MIN_MACOS)
  const cpu = arch === 'x64' ? 'x86_64' : 'arm64'
  assert.equal(sh('lipo', ['-archs', exe(app)]), cpu)
  const sqlite = path.join(app, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds', `darwin-${arch}.node`)
  assert.equal(sh('lipo', ['-archs', sqlite]), cpu)
  const lproj = readdirSync(app, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory() && e.name.endsWith('.lproj')).map((e) => e.name)
  assert.deepEqual([...new Set(lproj)].sort(), KEEP_LPROJ)
  assert.ok(existsSync(path.join(app, 'Contents', 'Resources', 'LICENSES.npm.txt')))
  const wire = await getCurrentFuseWire(app)
  for (const fuse of [FuseV1Options.RunAsNode, FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseV1Options.EnableNodeCliInspectArguments]) assert.equal(wire[fuse], FuseState.DISABLE)

  step('发布版直接启动')
  const shipped = spawn(exe(app), [], { env: env('shipped', PORT + 1), stdio: 'inherit' })
  try {
    // /api answers only the app's own window (session cookie); other processes get 401.
    const status = await poll('发布版的 /api', async () => (await fetch(`http://127.0.0.1:${PORT + 1}/api/bootstrap`)).status)
    assert.equal(status, 401)
    assert.match(await (await fetch(`http://127.0.0.1:${PORT + 1}/`)).text(), /<html/)
    assert.equal(shipped.exitCode, null)
  } finally {
    await stop(shipped)
  }

  step('自动化副本：页面、/api、token')
  // Playwright needs the main-process inspector; turn it on in a copy only, then re-sign (arm64 refuses broken signatures).
  const auto = path.join(root, 'automation', `${APP_NAME}.app`)
  sh('ditto', [app, auto])
  await flipFuses(auto, { version: FuseVersion.V1, [FuseV1Options.EnableNodeCliInspectArguments]: true })
  sh('codesign', ['--force', '--deep', '--sign', '-', auto])
  const autoEnv = env('automation', PORT)
  const running = await electron.launch({ executablePath: exe(auto), args: [], env: autoEnv, timeout: 120_000 })
  try {
    const page = await running.firstWindow()
    await page.route('https://*.novelai.net/**', (r) => r.fulfill({ status: 401, body: '{}' }))
    await page.waitForSelector('[data-testid="status-bar"]', { timeout: 60_000 })
    assert.equal(await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), APP_NAME)
    assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'mac')
    assert.equal(await page.evaluate(async () => (await fetch('/api/bootstrap')).status), 200)
    assert.equal(await page.evaluate(async () => (await fetch('/api/images')).status), 200)

    const tokenFile = path.join(autoEnv.PE_APP_DIR, 'nai-token.bin')
    await page.evaluate(() => window.peApp.token.set('pst-mac-smoke-1'))
    await poll('token 写盘', async () => existsSync(tokenFile) || undefined, 15_000)
    assert.ok(!readFileSync(tokenFile).toString('latin1').includes('pst-mac-smoke'))
    assert.equal(await page.evaluate(() => window.peApp.token.get()), 'pst-mac-smoke-1')
    await page.evaluate(() => window.peApp.token.set(''))
    assert.ok(!existsSync(tokenFile))

    step('关窗口后退出')
    const exited = new Promise((r) => running.process().once('exit', r))
    await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await Promise.race([exited, new Promise((_, no) => setTimeout(() => no(new Error('关窗口后 30 秒没退出')), 30_000))])
  } finally {
    if (running.process().exitCode === null) await running.close().catch(() => running.process().kill('SIGKILL'))
  }
  console.log(`\n✓ ${path.basename(dmg)} 冒烟通过`)
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
