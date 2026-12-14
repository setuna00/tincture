// macOS package smoke test for CI (.github/workflows/release-mac.yml); needs a Mac with a logged-in desktop.
// Usage: node scripts/mac-smoke.mjs <dmg> <arm64|x64>
// 1. The dmg mounts and holds the app plus the Applications shortcut; the signature verifies (--deep --strict).
// 2. Bundle id, minimum macOS, CPU type of the app and of better-sqlite3, only en / zh_CN .lproj, fuses off.
// 3. The release app starts as shipped: it serves the page and refuses /api without the window's session.
// 4. An automation copy (inspector fuse on, re-signed ad-hoc) runs under Playwright: the page loads, /api answers
//    the window (the backend opened SQLite) and the NAI token round-trips through safeStorage (Keychain) encrypted.
// 5. Mac window and menu: traffic-light position, the page's left inset, the app / Edit / Window menu (no reload or
//    developer tools); closing the window quits.
// 6. Second automation run: in background mode × only hides, activate shows the window again, and the native Quit
//    (terminate:, what ⌘Q and the Dock's Quit send) exits through the close flow.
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

/** Keychain calls can wait forever on an authorization prompt nobody answers on CI; fail with a reason instead. */
function within(promise, what, ms = 60_000) {
  let timer
  const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error(`${what}：${ms / 1000} 秒没返回（可能在等钥匙串授权框）`)), ms)))
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/**
 * CI runners have nobody to answer a Keychain prompt, and the login keychain may be locked: give safeStorage a fresh,
 * unlocked default keychain there, and put the previous ones back afterwards. Never on a developer's Mac.
 */
function ciKeychain() {
  if (process.env.CI !== 'true') return () => {}
  const unquote = (l) => l.trim().replace(/^"|"$/g, '')
  const before = unquote(sh('security', ['default-keychain', '-d', 'user']))
  const list = sh('security', ['list-keychains', '-d', 'user']).split('\n').map(unquote).filter(Boolean)
  const kc = path.join(root, 'smoke.keychain-db')
  sh('security', ['create-keychain', '-p', 'smoke', kc])
  sh('security', ['set-keychain-settings', kc])
  sh('security', ['unlock-keychain', '-p', 'smoke', kc])
  sh('security', ['list-keychains', '-d', 'user', '-s', kc, ...list])
  sh('security', ['default-keychain', '-d', 'user', '-s', kc])
  return () => {
    sh('security', ['default-keychain', '-d', 'user', '-s', before])
    sh('security', ['list-keychains', '-d', 'user', '-s', ...list])
    sh('security', ['delete-keychain', kc])
  }
}

/** Chromium's GPU and XPC complaints on runners without a GPU drown everything else out. */
const NOISE = /gl_display|gl_initializer|viz_main_impl|XPC error|GPU process/

/**
 * Prints the main process's output and the page's console, so a stuck step shows where it stopped. It also keeps the
 * pipes drained: on the Intel runner (no GPU) Chromium logs GPU errors nonstop, and the x64 app once did not exit for
 * 30 s after its window closed until this read them; with it, it exits in under a second.
 */
function relay(running, name) {
  for (const stream of [running.process().stdout, running.process().stderr])
    stream?.on('data', (d) => {
      for (const line of String(d).split('\n')) if (line.trim() && !NOISE.test(line)) console.log(`  [${name} 主进程] ${line}`)
    })
  const listen = (page) => page.on('console', (m) => console.log(`  [${name} 页面 ${m.type()}] ${m.text()}`))
  running.windows().forEach(listen)
  running.on('window', listen)
}

async function exits(running, act, what) {
  const t0 = Date.now()
  const exited = new Promise((r) => running.process().once('exit', r))
  await act().catch(() => {})
  try {
    await Promise.race([exited, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 30_000))])
    console.log(`  ${what}后 ${((Date.now() - t0) / 1000).toFixed(1)} 秒退出`)
  } catch {
    // Which stage of the close flow it is stuck in: the window still there = the page never confirmed; gone = quitting.
    const state = await within(
      running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), destroyed: w.isDestroyed(), loading: w.webContents.isLoading(), crashed: w.webContents.isCrashed() }))),
      '读窗口状态',
      10_000,
    ).catch((err) => String(err))
    throw new Error(`${what}后 30 秒没退出；窗口：${JSON.stringify(state)}`)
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

let restoreKeychain = () => {}
try {
  restoreKeychain = ciKeychain()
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
  // A key the shipped app made only trusts the shipped signature; the re-signed copy would wait on a prompt for it.
  if (process.env.CI === 'true') {
    try {
      execFileSync('security', ['delete-generic-password', '-s', `${APP_NAME} Safe Storage`], { stdio: 'ignore' })
    } catch {
      // No such key yet: nothing to remove.
    }
  }
  const autoEnv = env('automation', PORT)
  const running = await electron.launch({ executablePath: exe(auto), args: [], env: autoEnv, timeout: 120_000 })
  relay(running, '自动化')
  // Playwright disposes the app object once the app has exited; keep the process itself for the checks after that.
  const runningProc = running.process()
  try {
    const page = await running.firstWindow()
    await page.route('https://*.novelai.net/**', (r) => r.fulfill({ status: 401, body: '{}' }))
    await page.waitForSelector('[data-testid="status-bar"]', { timeout: 60_000 })
    assert.equal(await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), APP_NAME)
    assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'mac')
    assert.equal(await page.evaluate(async () => (await fetch('/api/bootstrap')).status), 200)
    assert.equal(await page.evaluate(async () => (await fetch('/api/images')).status), 200)

    const tokenFile = path.join(autoEnv.PE_APP_DIR, 'nai-token.bin')
    await within(page.evaluate(() => window.peApp.token.set('pst-mac-smoke-1')), 'token 写入')
    await poll('token 写盘', async () => existsSync(tokenFile) || undefined, 15_000)
    assert.ok(!readFileSync(tokenFile).toString('latin1').includes('pst-mac-smoke'))
    assert.equal(await within(page.evaluate(() => window.peApp.token.get()), 'token 读取'), 'pst-mac-smoke-1')
    await within(page.evaluate(() => window.peApp.token.set('')), 'token 清除')
    assert.ok(!existsSync(tokenFile))

    step('红绿灯、左边让位、应用菜单')
    assert.deepEqual(await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getWindowButtonPosition()), { x: 12, y: 10 })
    assert.equal(await page.evaluate(() => window.peApp.titleBarInsetLeft), 78)
    // Role names are compared in lower case: Electron may normalise them.
    const menu = await running.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((m) => m.submenu?.items.map((i) => (i.role ?? i.type).toLowerCase())))
    assert.deepEqual(menu, [
      ['about', 'separator', 'hide', 'hideothers', 'unhide', 'separator', 'quit'],
      ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectall'],
      ['minimize', 'zoom'],
    ])

    step('关窗口后退出')
    await exits(running, () => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()), '关窗口')
  } finally {
    if (runningProc.exitCode === null) await running.close().catch(() => runningProc.kill('SIGKILL'))
  }

  step('后台模式：× 只藏窗口，activate 显示，⌘Q（terminate:）退出')
  const again = await electron.launch({ executablePath: exe(auto), args: [], env: env('quit', PORT + 2), timeout: 120_000 })
  relay(again, '后台')
  const againProc = again.process()
  try {
    const page = await again.firstWindow()
    await page.route('https://*.novelai.net/**', (r) => r.fulfill({ status: 401, body: '{}' }))
    await page.waitForSelector('[data-testid="status-bar"]', { timeout: 60_000 })
    // What launching again with --background does to the running app.
    await again.evaluate(({ app }) => app.emit('second-instance', {}, ['--background']))
    await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await new Promise((r) => setTimeout(r, 3000))
    assert.equal(againProc.exitCode, null)
    assert.equal(await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false)
    await again.evaluate(({ app }) => app.emit('activate'))
    await poll('activate 显示窗口', async () => (await again.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())) || undefined, 10_000)
    await exits(again, () => again.evaluate(({ Menu }) => Menu.sendActionToFirstResponder('terminate:')), '⌘Q')
  } finally {
    if (againProc.exitCode === null) await again.close().catch(() => againProc.kill('SIGKILL'))
  }
  console.log(`\n✓ ${path.basename(dmg)} 冒烟通过`)
} finally {
  try {
    restoreKeychain()
  } catch (err) {
    console.warn(`钥匙串没还原：${err.message}`)
  }
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
