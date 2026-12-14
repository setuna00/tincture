// Linux package smoke test for CI (.github/workflows/release-linux.yml) or a Docker container; windows only reach Xvfb.
// Usage: xvfb-run -a node scripts/linux-smoke.mjs <release/Tincture-<version>-linux-x64> [--install]
// 1. SHA256SUMS covers the AppImage, deb and rpm and matches them.
// 2. deb / rpm metadata and contents: version, x86-64, maintainer, /opt/<app>, the .desktop file named after the app id,
//    icons, post-install script; the deb's executable and better-sqlite3 are x86-64 ELF and the fuses are off.
// 3. --install (needs sudo): apt installs the deb with its dependencies, /usr/bin/tincture starts as shipped, serves the
//    page and refuses /api without the window's session; the package is removed afterwards.
// 4. The AppImage extracts and starts as shipped (APPIMAGE_EXTRACT_AND_RUN: no FUSE needed).
// 5. An automation copy (inspector fuse on) runs under Playwright with no keyring: the page loads, /api answers the window
//    (the backend opened SQLite), desktop name / X11 WM_CLASS match the .desktop file, safeStorage falls back to basic_text
//    and the NAI token is refused rather than stored; closing the window quits.
// 6. With CI=true and gnome-keyring installed: a private D-Bus session with an unlocked Secret Service, where the token
//    round-trips through gnome_libsecret encrypted. It never touches the user's own session or keyring.
// Temporary folders only; NAI requests are answered locally so nothing costs Anlas.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, closeSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { flipFuses, FuseState, FuseV1Options, FuseVersion, getCurrentFuseWire } from '@electron/fuses'
import { _electron as electron } from '@playwright/test'
import { APP_ID, EXECUTABLE } from './lib/release-linux.mjs'

const [arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const INSTALL = process.argv.includes('--install')
if (!arg) throw new Error('用法：xvfb-run -a node scripts/linux-smoke.mjs <release/Tincture-<版本>-linux-x64> [--install]')
const dir = path.resolve(arg)
if (!process.env.DISPLAY) throw new Error('没有 DISPLAY：请用 xvfb-run 启动')
const APP_NAME = readFileSync('server/config.ts', 'utf8').match(/export const APP_NAME = '([^']+)'/)[1]
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version
const DESKTOP = `${APP_ID}.desktop`
const PORT = 4601
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', ...opts }).trim()
/** Runs a command with its output on this console (or discarded), for commands whose output is not read. */
const run = (cmd, args, opts = {}) => void execFileSync(cmd, args, { stdio: 'inherit', ...opts })
const has = (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0
const step = (what) => console.log(`\n▶ ${what}`)

const root = mkdtempSync(path.join(os.tmpdir(), 'pe-linux-smoke-'))
const env = (name, port, extra = {}) => {
  // Without a session bus and a known desktop, Chromium picks basic_text; the keyring run adds both back in extra.
  const { DBUS_SESSION_BUS_ADDRESS: _bus, XDG_CURRENT_DESKTOP: _desktop, ...rest } = process.env
  return { ...rest, PE_APP_DIR: path.join(root, `${name}-app`), PE_LIBRARY_DIR: path.join(root, `${name}-library`), PE_PORT: String(port), PE_NO_FOCUS: '1', ...extra }
}

async function poll(what, fn, ms = 60_000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn().catch(() => undefined)
    if (v !== undefined) return v
    if (Date.now() > end) throw new Error(`${what}：${ms / 1000} 秒没等到`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** Secret Service calls can wait forever on a prompt nobody answers; fail with a reason instead. */
function within(promise, what, ms = 60_000) {
  let timer
  const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error(`${what}：${ms / 1000} 秒没返回（可能在等钥匙串解锁）`)), ms)))
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}

/** Chromium's GPU, D-Bus and sandbox complaints on a headless runner drown everything else out. */
const NOISE = /gl_display|gl_initializer|viz_main_impl|gpu_init|GPU process|angle_platform|dbus|bus\.cc|object_proxy|libva|vaInitialize|Fontconfig|sandbox_linux|ozone_platform|ui_base_features/i

/**
 * Prints a process's output so a stuck step shows where it stopped, and keeps the pipes drained: on the Mac CI runner without
 * a GPU, Chromium's nonstop GPU errors filled the pipe and the app did not exit for 30 s after its window closed.
 */
function drain(child, name) {
  for (const stream of [child.stdout, child.stderr])
    stream?.on('data', (d) => {
      for (const line of String(d).split('\n')) if (line.trim() && !NOISE.test(line)) console.log(`  [${name}] ${line}`)
    })
}
/**
 * Under Playwright the main process runs with an inspector; on Linux, Node then ends its exit by waiting for that session
 * to go away and prints this. The app has finished quitting by then; the shipped app has no inspector and simply exits.
 */
const AWAITING_DEBUGGER = 'Waiting for the debugger to disconnect'
const quitReached = new WeakMap()

function relay(running, name) {
  const proc = running.process()
  drain(proc, `${name} 主进程`)
  quitReached.set(running, new Promise((r) => proc.stderr?.on('data', (d) => String(d).includes(AWAITING_DEBUGGER) && r())))
  const listen = (page) => page.on('console', (m) => console.log(`  [${name} 页面 ${m.type()}] ${m.text()}`))
  running.windows().forEach(listen)
  running.on('window', listen)
}

/** ELF header: 64-bit (EI_CLASS 2), little endian, e_machine 0x3E (x86-64). */
function assertX64Elf(file) {
  const fd = openSync(file, 'r')
  const head = Buffer.alloc(20)
  readSync(fd, head, 0, 20, 0)
  closeSync(fd)
  assert.equal(head.subarray(0, 4).toString('latin1'), '\x7fELF', `${file} 不是 ELF`)
  assert.equal(head[4], 2, `${file} 不是 64 位`)
  assert.equal(head.readUInt16LE(18), 0x3e, `${file} 不是 x86-64`)
}

/** The fields of a .desktop file's [Desktop Entry] group. */
function desktopEntry(file) {
  const fields = {}
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z]+)=(.*)$/)
    if (m) fields[m[1]] ??= m[2]
  }
  return fields
}

/** Starts a shipped executable in its own process group, so stopping it also stops the AppImage runtime's child and Chromium's helpers. */
function launch(exe, args, e, name) {
  const child = spawn(exe, args, { env: e, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  drain(child, name)
  return child
}
/**
 * Kills the whole group at once. These launches only check startup (the automation runs cover closing). A SIGTERM to the
 * group also hits the renderer, so the page may never confirm the close and the app waits out the 5-minute close cap; the
 * AppImage runtime then exits while its app lives on holding our output pipes, and this script never ends.
 */
async function stop(child) {
  const exited = child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : new Promise((r) => child.once('exit', r))
  try {
    process.kill(-child.pid, 'SIGKILL')
  } catch {
    // Already gone.
  }
  await exited
  child.stdout?.destroy()
  child.stderr?.destroy()
}

/** The shipped app answers the page to anyone and /api only to its own window (session cookie). */
async function servesPageNotApi(child, port, what) {
  const status = await poll(`${what}的 /api`, async () => {
    if (child.exitCode !== null) throw new Error(`${what}已退出（${child.exitCode}）`)
    return (await fetch(`http://127.0.0.1:${port}/api/bootstrap`)).status
  })
  assert.equal(status, 401)
  assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /<html/)
  assert.equal(child.exitCode, null)
}

async function exits(running, act, what) {
  const t0 = Date.now()
  const proc = running.process()
  const exited = new Promise((r) => proc.once('exit', () => r('退出')))
  const quit = quitReached.get(running).then(() => '走完退出（只等自动化的调试连接断开）')
  await act().catch(() => {})
  try {
    const how = await Promise.race([exited, quit, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 30_000))])
    console.log(`  ${what}后 ${((Date.now() - t0) / 1000).toFixed(1)} 秒${how}`)
    if (proc.exitCode === null && proc.signalCode === null) await closeAutomation(running, proc)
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

/** Disconnects Playwright, which lets a main process waiting on its inspector exit; kills it if that does not happen. */
async function closeAutomation(running, proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  const exited = new Promise((r) => proc.once('exit', r))
  await within(running.close(), '断开自动化', 20_000).catch(() => {})
  const timer = setTimeout(() => proc.kill('SIGKILL'), 10_000)
  await exited
  clearTimeout(timer)
}

/**
 * A private session bus with gnome-keyring's Secret Service, unlocked with a throwaway password, its files and sockets under
 * the temporary folder. Returns the environment for the app and a function that stops both daemons.
 */
function privateKeyring() {
  const home = path.join(root, 'keyring-home')
  const runtime = path.join(root, 'keyring-run')
  mkdirSync(home)
  mkdirSync(runtime)
  chmodSync(runtime, 0o700)
  const base = { ...process.env, HOME: home, XDG_RUNTIME_DIR: runtime, XDG_DATA_HOME: path.join(home, '.local', 'share') }
  const [address, pid] = sh('dbus-daemon', ['--session', '--fork', '--print-address=1', '--print-pid=1'], { env: base }).split('\n')
  const busEnv = { ...base, DBUS_SESSION_BUS_ADDRESS: address }
  const started = sh('gnome-keyring-daemon', ['--unlock', '--components=secrets', '--daemonize'], { env: busEnv, input: 'pe-smoke' })
  const keyringPid = started.match(/GNOME_KEYRING_PID=(\d+)/)?.[1]
  return {
    env: { DBUS_SESSION_BUS_ADDRESS: address, XDG_RUNTIME_DIR: runtime, XDG_CURRENT_DESKTOP: 'GNOME' },
    stop() {
      for (const p of [keyringPid, pid])
        try {
          if (p) process.kill(Number(p), 'SIGTERM')
        } catch {
          // Already gone.
        }
    },
  }
}

/** Starts the automation copy under Playwright and waits for the page; NAI is answered locally. */
async function startAutomation(exe, e, name) {
  const running = await electron.launch({ executablePath: exe, args: [], env: e, timeout: 120_000 })
  const proc = running.process()
  relay(running, name)
  try {
    const page = await running.firstWindow()
    await page.route('https://*.novelai.net/**', (r) => r.fulfill({ status: 401, body: '{}' }))
    await page.waitForSelector('[data-testid="status-bar"]', { timeout: 60_000 })
    const backend = await within(
      running.evaluate(async ({ safeStorage }) => {
        await safeStorage.isAsyncEncryptionAvailable()
        return safeStorage.getSelectedStorageBackend()
      }),
      '读 safeStorage 后端',
    )
    console.log(`  safeStorage 后端：${backend}`)
    return { running, proc, page, backend }
  } catch (err) {
    await closeAutomation(running, proc)
    throw err
  }
}

const children = []
let keyring = null
try {
  step('SHA256SUMS')
  const files = readdirSync(dir)
  const pkg = (ext) => {
    const hits = files.filter((f) => f.endsWith(ext))
    assert.equal(hits.length, 1, `${ext}：${hits.join('、') || '没有'}`)
    return path.join(dir, hits[0])
  }
  const [appImage, deb, rpm] = ['.AppImage', '.deb', '.rpm'].map(pkg)
  const sums = readFileSync(path.join(dir, 'SHA256SUMS'), 'utf8').trim().split('\n').map((l) => l.split(/\s+\*?/))
  assert.deepEqual(sums.map(([, f]) => f).sort(), [appImage, deb, rpm].map((f) => path.basename(f)).sort())
  for (const [hash, f] of sums) assert.equal(createHash('sha256').update(readFileSync(path.join(dir, f))).digest('hex'), hash, f)
  for (const f of [appImage, deb, rpm]) console.log(`  ${path.basename(f)}  ${(statSync(f).size / 1024 / 1024).toFixed(0)} MB`)

  step('deb：信息、文件、fuses、better-sqlite3')
  const field = (f) => sh('dpkg-deb', ['-f', deb, f])
  assert.equal(field('Version'), VERSION)
  assert.equal(field('Architecture'), 'amd64')
  assert.match(field('Maintainer'), /users\.noreply\.github\.com/)
  console.log(`  Package ${field('Package')} · Depends ${field('Depends')}`)
  const debRoot = path.join(root, 'deb')
  sh('dpkg-deb', ['-x', deb, debRoot])
  const opt = path.join(debRoot, 'opt', APP_NAME)
  const exe = path.join(opt, EXECUTABLE)
  assertX64Elf(exe)
  assert.ok(statSync(exe).mode & 0o111, '可执行文件没有执行位')
  const sqlite = path.join(opt, 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds', 'linux-x64.node')
  assertX64Elf(sqlite)
  for (const f of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'LICENSES.npm.txt', 'LICENSE.electron.txt']) assert.ok(existsSync(path.join(opt, f)), f)
  assert.deepEqual(readdirSync(path.join(opt, 'locales')).sort(), ['en-US.pak', 'zh-CN.pak'])
  const wire = await getCurrentFuseWire(exe)
  for (const fuse of [FuseV1Options.RunAsNode, FuseV1Options.EnableNodeOptionsEnvironmentVariable, FuseV1Options.EnableNodeCliInspectArguments]) assert.equal(wire[fuse], FuseState.DISABLE)
  const entry = desktopEntry(path.join(debRoot, 'usr', 'share', 'applications', DESKTOP))
  console.log(`  ${DESKTOP}：${JSON.stringify(entry)}`)
  assert.equal(entry.Name, APP_NAME)
  assert.equal(entry.StartupWMClass, APP_ID)
  assert.match(entry.Exec, new RegExp(`^"?/opt/${APP_NAME}/${EXECUTABLE}"?( |$)`))
  assert.ok(existsSync(path.join(debRoot, 'usr', 'share', 'icons', 'hicolor', '256x256', 'apps', `${entry.Icon}.png`)), `图标 ${entry.Icon}`)
  const control = path.join(root, 'deb-control')
  sh('dpkg-deb', ['-e', deb, control])
  assert.match(readFileSync(path.join(control, 'postinst'), 'utf8'), /chrome-sandbox/)

  step('rpm：信息、文件、装后脚本')
  if (has('rpm')) {
    const q = (fmt) => sh('rpm', ['-qp', '--nosignature', '--queryformat', fmt, rpm])
    assert.equal(q('%{VERSION}'), VERSION)
    assert.equal(q('%{ARCH}'), 'x86_64')
    assert.match(q('%{PACKAGER}'), /users\.noreply\.github\.com/)
    const list = sh('rpm', ['-qpl', '--nosignature', rpm]).split('\n')
    for (const f of [`/opt/${APP_NAME}/${EXECUTABLE}`, `/usr/share/applications/${DESKTOP}`, `/opt/${APP_NAME}/resources/app.asar`]) assert.ok(list.includes(f), f)
    assert.match(sh('rpm', ['-qp', '--nosignature', '--scripts', rpm]), /chrome-sandbox/)
  } else console.log('  没有 rpm 命令，跳过（CI 里装了）')

  step('AppImage：解开、直接启动')
  chmodSync(appImage, 0o755)
  const extractAt = path.join(root, 'appimage')
  mkdirSync(extractAt)
  run(appImage, ['--appimage-extract'], { cwd: extractAt, stdio: ['ignore', 'ignore', 'inherit'] })
  const squash = path.join(extractAt, 'squashfs-root')
  assertX64Elf(path.join(squash, EXECUTABLE))
  assert.ok(existsSync(path.join(squash, 'AppRun')))
  assert.ok(existsSync(path.join(squash, 'resources', 'app.asar.unpacked', 'node_modules', 'better-sqlite3', 'prebuilds', 'linux-x64.node')))
  assert.equal(desktopEntry(path.join(squash, DESKTOP)).StartupWMClass, APP_ID)
  // The runtime mounts with FUSE by default; extract-and-run needs no /dev/fuse (containers) and still goes through AppRun.
  const fromAppImage = launch(appImage, [], env('appimage', PORT + 1, { APPIMAGE_EXTRACT_AND_RUN: '1', TMPDIR: root }), 'AppImage')
  children.push(fromAppImage)
  try {
    await servesPageNotApi(fromAppImage, PORT + 1, 'AppImage')
  } finally {
    await stop(fromAppImage)
  }

  if (INSTALL) {
    step('apt 安装 deb，/usr/bin/tincture 直接启动')
    run('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', path.resolve(deb)], { env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } })
    try {
      const sandbox = statSync(`/opt/${APP_NAME}/chrome-sandbox`)
      console.log(`  chrome-sandbox ${(sandbox.mode & 0o7777).toString(8)}（userns 不可用时装后脚本设 4755）`)
      const installed = launch(`/usr/bin/${EXECUTABLE}`, [], env('installed', PORT + 2), '安装版')
      children.push(installed)
      try {
        await servesPageNotApi(installed, PORT + 2, '安装版')
      } finally {
        await stop(installed)
      }
    } finally {
      run('sudo', ['dpkg', '--remove', field('Package')])
      assert.ok(!existsSync(`/opt/${APP_NAME}/${EXECUTABLE}`))
    }
  } else {
    step('deb 解出来的程序直接启动（没给 --install）')
    const shipped = launch(exe, [], env('shipped', PORT + 2), '发布版')
    children.push(shipped)
    try {
      await servesPageNotApi(shipped, PORT + 2, '发布版')
    } finally {
      await stop(shipped)
    }
  }

  step('自动化副本，没有钥匙串：页面、/api、desktop 名、token 不存')
  // Playwright needs the main-process inspector; turn it on in a copy only.
  const auto = path.join(root, 'automation', APP_NAME)
  cpSync(opt, auto, { recursive: true, verbatimSymlinks: true })
  const autoExe = path.join(auto, EXECUTABLE)
  await flipFuses(autoExe, { version: FuseVersion.V1, [FuseV1Options.EnableNodeCliInspectArguments]: true })
  const plainEnv = env('automation', PORT)
  const { running, proc, page, backend } = await startAutomation(autoExe, plainEnv, '自动化')
  try {
    assert.equal(await running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle()), APP_NAME)
    assert.equal(await page.evaluate(() => document.documentElement.dataset.platform), 'linux')
    assert.equal(await page.evaluate(async () => (await fetch('/api/bootstrap')).status), 200)
    assert.equal(await page.evaluate(async () => (await fetch('/api/images')).status), 200)
    // Electron derives the Wayland app_id and the X11 WM_CLASS from CHROME_DESKTOP, which setDesktopName sets.
    assert.equal(await running.evaluate(() => process.env.CHROME_DESKTOP), DESKTOP)
    if (has('xwininfo')) {
      // Each window line ends with its WM_CLASS as ("instance" "class").
      const tree = sh('xwininfo', ['-root', '-tree'])
      const ours = tree.split('\n').filter((l) => l.includes(`("${APP_ID}" "${APP_ID}")`))
      assert.ok(ours.length, `没有 WM_CLASS 是 ${APP_ID} 的窗口：\n${tree}`)
      console.log(`  X11 窗口：${ours[0].trim()}`)
    }

    assert.equal(backend, 'basic_text')
    const tokenFile = path.join(plainEnv.PE_APP_DIR, 'nai-token.bin')
    const refused = await within(page.evaluate(() => window.peApp.token.set('pst-linux-smoke-1').then(() => 'saved', (e) => String(e))), 'token 写入')
    assert.match(refused, /系统加密不可用/)
    assert.ok(!existsSync(tokenFile))
    assert.equal(await within(page.evaluate(() => window.peApp.token.get()), 'token 读取'), '')

    step('关窗口后退出')
    await exits(running, () => running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()), '关窗口')
  } finally {
    await closeAutomation(running, proc)
  }

  if (process.env.CI === 'true' && has('gnome-keyring-daemon') && has('dbus-daemon')) {
    step('自动化副本，有 Secret Service（gnome-keyring）：token 加密存取')
    keyring = privateKeyring()
    const keyEnv = env('keyring', PORT + 3, keyring.env)
    const again = await startAutomation(autoExe, keyEnv, '钥匙串')
    try {
      assert.equal(again.backend, 'gnome_libsecret')
      const tokenFile = path.join(keyEnv.PE_APP_DIR, 'nai-token.bin')
      await within(again.page.evaluate(() => window.peApp.token.set('pst-linux-smoke-2')), 'token 写入')
      await poll('token 写盘', async () => existsSync(tokenFile) || undefined, 15_000)
      const stored = readFileSync(tokenFile)
      console.log(`  密文开头 ${JSON.stringify(stored.subarray(0, 3).toString('latin1'))}，${stored.length} 字节`)
      assert.ok(!stored.toString('latin1').includes('pst-linux-smoke'))
      assert.equal(await within(again.page.evaluate(() => window.peApp.token.get()), 'token 读取'), 'pst-linux-smoke-2')
      await within(again.page.evaluate(() => window.peApp.token.set('')), 'token 清除')
      assert.ok(!existsSync(tokenFile))
      await exits(again.running, () => again.running.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()), '关窗口')
    } finally {
      await closeAutomation(again.running, again.proc)
    }
  } else console.log('\n（不是 CI 或没装 gnome-keyring / dbus：跳过真加密那一步）')

  console.log(`\n✓ ${path.basename(dir)} 冒烟通过`)
} finally {
  for (const c of children) await stop(c).catch(() => {})
  keyring?.stop()
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
