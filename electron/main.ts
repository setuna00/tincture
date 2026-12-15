import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, safeStorage, screen, session, shell, Tray, type IpcMainEvent, type IpcMainInvokeEvent, type Rectangle } from 'electron'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { APP_NAME, APP_PORT, loadConfig, SESSION_COOKIE } from '../server/config.ts'
import { DragFiles, dragIcon, runDrag } from './drag-out.ts'
import { editMenuTemplate } from './edit-menu.ts'
import { iconFile } from './icon.ts'
import { languageOf, TEXT, type Lang } from './language.ts'
import { linuxStartup } from './linux.ts'
import { appMenuTemplate, BAR_H, devShortcut, titleBarInsetLeft, windowChrome } from './mac.ts'
import { rendererSource } from './renderer-source.ts'
import { backendCloser, type Backend } from './shutdown.ts'
import { systemCipher, TokenStore } from './token.ts'

const config = loadConfig()
const port = process.env.PE_PORT ? config.port : APP_PORT
/** Per-launch secret for the built-in backend's /api: only this app's window holds it, as an HttpOnly cookie. */
const sessionKey = randomBytes(32).toString('base64url')
const here = import.meta.dirname
const { devUrl, www } = rendererSource(app.isPackaged, path.join(here, 'www'), process.env)
// Background mode (`--background`): no window on start, a tray icon, × hides back to the tray, and the page accepts AI agents.
const BACKGROUND = '--background'
let background = process.argv.includes(BACKGROUND)

const WINDOW_TEXT = {
  zh: { portInUse: (port: number) => `端口 ${port} 已被占用`, pickLibrary: '选择图库文件夹' },
  en: { portInUse: (port: number) => `Port ${port} is already in use`, pickLibrary: 'Choose library folder' },
}

const SHELL = { light: '#eff0f4', dark: '#080910' }
const MAC = process.platform === 'darwin'

app.setName(APP_NAME)
app.setPath('userData', path.join(config.appDir, 'electron'))
// Linux: the desktop entry name (taskbar grouping) and the Wayland IME switch, both before ready.
linuxStartup(app, process.platform)

// Electron scopes the instance lock to userData, so isolated test profiles do not collide with the real app.
// Reopening must cancel the pending close so its completion cannot destroy the restored window.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return
    if (win.isDestroyed()) return relaunchAfterQuit(argv)
    if (argv.includes(BACKGROUND)) enterBackground(win)
    else showWindow(win)
  })
  // macOS does not start a second instance when the app is opened again from the Dock or Finder; it emits activate instead.
  if (MAC) app.on('activate', () => win && (win.isDestroyed() ? relaunchAfterQuit([]) : showWindow(win)))
  // ⌘Q, the app menu's Quit and the Dock's Quit call app.quit(); like the tray's Quit, it must close even a background-mode window.
  if (MAC) app.on('before-quit', () => (quitting = true))
  // Electron ready waits for the ESM entry to finish; top-level await would deadlock startup.
  app
    .whenReady()
    .then(start)
    .catch((e: Error) => fail(e.message))
}

let win: BrowserWindow | null = null
let tray: Tray | null = null
/** Set by the tray's Quit; without it, closing a background-mode window only hides it. */
let quitting = false
/** A background-mode window is created hidden; window state must not be saved or maximized until it is first shown. */
let shown = false
let maximizeOnShow = false
let server: Backend | null = null
/** Closes the built-in backend once the window is gone (connections a closing server would wait on are dropped). */
let closeServer: (() => Promise<void>) | null = null
/** Reject IPC from other origins to keep privileged preload operations confined to the app. */
let origin = ''

const appVersion = () => (app.isPackaged ? app.getVersion() : (JSON.parse(readFileSync(path.join(here, '..', 'package.json'), 'utf8')) as { version: string }).version)

// Danbooru's API rules require a unique User-Agent per application, not a library or browser default.
function setDanbooruUserAgent() {
  const ua = `${APP_NAME}/${appVersion()}`
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: ['*://*.donmai.us/*'] }, (d, done) => done({ requestHeaders: { ...d.requestHeaders, 'User-Agent': ua } }))
}

async function start() {
  dragFiles.clear()
  setDanbooruUserAgent()
  // Electron's default menu enables Ctrl+W and Ctrl+R, bypassing the app's shortcut handling; macOS gets a minimal menu instead.
  setAppMenu()
  let url = devUrl
  if (!url) {
    const { buildApp } = await import('../server/app.ts')
    const fastify = await buildApp({ ...config, port, staticDir: www, sessionKey }, { reveal: (dir) => shell.openPath(dir) })
    try {
      await fastify.listen({ host: '127.0.0.1', port })
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      return fail(err.code === 'EADDRINUSE' ? WINDOW_TEXT[languageOf(app.getLocale())].portInUse(port) : err.message)
    }
    server = fastify
    closeServer = backendCloser(fastify)
    url = `http://127.0.0.1:${port}/`
    await session.defaultSession.cookies.set({ url, name: SESSION_COOKIE, value: sessionKey, httpOnly: true, sameSite: 'strict' })
  }
  origin = new URL(url).origin
  // Confine clipboard access to the app's main frame so untrusted frames cannot read it.
  const clipboardAllowed = (wc: Electron.WebContents | null, permission: string, requestingUrl: string, mainFrame: boolean) => {
    if (!win || wc !== win.webContents || !mainFrame || !['clipboard-read', 'clipboard-sanitized-write'].includes(permission)) return false
    try { return new URL(requestingUrl).origin === origin } catch { return false }
  }
  session.defaultSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
    clipboardAllowed(wc, permission, details.requestingUrl ?? requestingOrigin, details.isMainFrame))
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) =>
    callback(clipboardAllowed(wc, permission, details.requestingUrl, details.isMainFrame)))
  win = await createWindow(url)
  if (background) showTray()
}

/**
 * The window is already gone and the app is quitting (window-all-closed): opening the app again then cannot reach a window,
 * so start a new instance once this one has exited, with --background if that launch asked for it.
 */
let relaunching = false
function relaunchAfterQuit(argv: string[]) {
  if (relaunching) return
  relaunching = true
  app.relaunch({ args: [...process.argv.slice(1).filter((a) => a !== BACKGROUND), ...(argv.includes(BACKGROUND) ? [BACKGROUND] : [])] })
}

function showWindow(w: BrowserWindow) {
  cancelClose(w)
  quitting = false
  if (!shown && maximizeOnShow) w.maximize()
  shown = true
  if (w.isMinimized()) w.restore()
  if (process.env.PE_NO_FOCUS === '1') return w.showInactive()
  w.show()
  w.focus()
}

/** Launching again with --background keeps the app running for agents (cancelling a close in progress) without showing it. */
function enterBackground(w: BrowserWindow) {
  quitting = false
  if (!background) {
    background = true
    w.webContents.send('pe:background')
  }
  cancelClose(w)
  w.webContents.setBackgroundThrottling(false)
  showTray()
}

function trayMenu() {
  const t = TEXT[uiLang ?? languageOf(app.getLocale())]
  return Menu.buildFromTemplate([
    { label: t.showWindow, click: () => win && !win.isDestroyed() && showWindow(win) },
    { type: 'separator' },
    { label: t.quit, click: quitFromTray },
  ])
}
function setAppMenu() {
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate(appMenuTemplate(uiLang ?? languageOf(app.getLocale()), APP_NAME)) : null)
}
function showTray() {
  if (tray) return
  tray = new Tray(iconFile(here, process.platform, 'tray'))
  tray.setToolTip(APP_NAME)
  tray.setContextMenu(trayMenu())
  tray.on('click', () => win && !win.isDestroyed() && showWindow(win))
}
// Quit goes through the normal close so generation and library writes finish first.
function quitFromTray() {
  quitting = true
  if (!win || win.isDestroyed()) return app.quit()
  win.close()
}

const fromPage = (e: IpcMainEvent | IpcMainInvokeEvent) => !!e.senderFrame && new URL(e.senderFrame.url).origin === origin
const HEX = /^#[0-9a-f]{6}$/i

let uiLang: Lang | undefined
ipcMain.on('pe:language', (e, lang: unknown) => {
  if (!fromPage(e) || (lang !== 'zh' && lang !== 'en') || lang === uiLang) return
  uiLang = lang
  tray?.setContextMenu(trayMenu())
  if (MAC) setAppMenu()
})
ipcMain.handle('pe:background', (e) => fromPage(e) && background)
// The page skips its confirmations only while nobody can see them.
ipcMain.handle('pe:unattended', (e) => fromPage(e) && background && !!win && !win.isVisible())

const THEMES = new Set(['system', 'light', 'dark'])
ipcMain.on('pe:theme', (e, t: { shell?: unknown; symbol?: unknown; mode?: unknown }) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || !fromPage(e) || typeof t?.shell !== 'string' || typeof t.symbol !== 'string' || !HEX.test(t.shell) || !HEX.test(t.symbol)) return
  w.setBackgroundColor(t.shell)
  // macOS has no overlay; the app's appearance colours the traffic lights, menus and system dialogs.
  // Only the page's theme setting is used: forcing light / dark from its colours would freeze prefers-color-scheme for "system".
  if (!MAC) w.setTitleBarOverlay({ color: '#00000000', symbolColor: t.symbol, height: BAR_H })
  else if (typeof t.mode === 'string' && THEMES.has(t.mode) && nativeTheme.themeSource !== t.mode) nativeTheme.themeSource = t.mode as typeof nativeTheme.themeSource
})

// Only a fully loaded renderer can acknowledge a flush; startup error pages cannot.
const canFlush = new Set<number>()
ipcMain.on('pe:can-flush', (e) => fromPage(e) && canFlush.add(e.sender.id))

// Keep the renderer alive until generation and library writes finish; accept only the current close attempt's acknowledgement.
// Bound a stuck shutdown: pe:unsent recovers document writes, but images not yet saved can be lost at this timeout.
const CLOSE_MAX = 5 * 60_000
let closeSeq = 0
let closing: { id: number; timer: NodeJS.Timeout } | null = null
let closeNow = false

function startClose(w: BrowserWindow) {
  const id = ++closeSeq
  closing = { id, timer: setTimeout(() => finishClose(w, id), CLOSE_MAX) }
  // Hidden renderers throttle timers; generation and pending writes must keep running during shutdown.
  w.webContents.setBackgroundThrottling(false)
  w.hide()
  w.webContents.send('pe:before-close', id)
}
function currentClose(id: number) {
  return closing?.id === id ? closing : null
}
function finishClose(w: BrowserWindow, id: number) {
  const attempt = currentClose(id)
  if (!attempt || w.isDestroyed()) return
  clearTimeout(attempt.timer)
  closing = null
  closeNow = true
  w.close()
}
function cancelClose(w: BrowserWindow) {
  if (!closing) return
  clearTimeout(closing.timer)
  closing = null
  w.webContents.send('pe:cancel-close')
  w.webContents.setBackgroundThrottling(!background)
}
ipcMain.on('pe:close-ready', (e, id: unknown) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (w && fromPage(e) && typeof id === 'number') finishClose(w, id)
})

// OS-backed encryption protects NAI tokens and AI keys; AI keys are serialized as { serviceId: key }.
const cipher = systemCipher(safeStorage, process.platform)
const tokens = new TokenStore(path.join(config.appDir, 'nai-token.bin'), cipher)
const aiKeys = new TokenStore(path.join(config.appDir, 'ai-keys.bin'), cipher)
ipcMain.handle('pe:token-get', (e) => (fromPage(e) ? tokens.get() : ''))
ipcMain.handle('pe:token-set', (e, token: unknown) => {
  if (!fromPage(e) || typeof token !== 'string') throw new Error('不认这个请求')
  return tokens.set(token.trim())
})
ipcMain.handle('pe:ai-keys-get', (e) => (fromPage(e) ? aiKeys.get() : ''))
ipcMain.handle('pe:ai-keys-set', (e, keys: unknown) => {
  if (!fromPage(e) || typeof keys !== 'string') throw new Error('不认这个请求')
  return aiKeys.set(keys)
})

ipcMain.handle('pe:pick-folder', async (e, current: unknown) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || !fromPage(e)) return null
  const r = await dialog.showOpenDialog(w, { title: WINDOW_TEXT[uiLang ?? languageOf(app.getLocale())].pickLibrary, defaultPath: typeof current === 'string' ? current : undefined, properties: ['openDirectory', 'createDirectory'] })
  return r.canceled ? null : (r.filePaths[0] ?? null)
})

ipcMain.on('pe:flash', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || !fromPage(e) || w.isFocused()) return
  w.flashFrame(true)
  w.once('focus', () => w.flashFrame(false))
})

const dragFiles = new DragFiles(path.join(config.appDir, 'drag'))
ipcMain.handle('pe:drag-find', (e, key: unknown) => (fromPage(e) && typeof key === 'string' ? dragFiles.find(key) : null))
ipcMain.handle('pe:drag-write', (e, f: { key?: unknown; name?: unknown; ext?: unknown; bytes?: unknown }) => {
  if (!fromPage(e) || typeof f?.key !== 'string' || typeof f.name !== 'string' || typeof f.ext !== 'string' || !(f.bytes instanceof Uint8Array)) throw new Error('不认这个请求')
  return dragFiles.write(f.key, f.name, f.ext, f.bytes)
})
ipcMain.on('pe:drag-start', (e, d: { paths?: unknown; icon?: unknown; scale?: unknown }) => {
  const paths = Array.isArray(d?.paths) ? d.paths.filter((p): p is string => typeof p === 'string' && dragFiles.owns(p)) : []
  if (!fromPage(e) || !paths.length) return void e.sender.send('pe:drag-end')
  const scale = typeof d.scale === 'number' && d.scale > 0 && d.scale <= 4 ? d.scale : 1
  const drawn = d.icon instanceof Uint8Array ? nativeImage.createFromBuffer(Buffer.from(d.icon), { scaleFactor: scale }) : nativeImage.createEmpty()
  const icon = dragIcon(drawn, process.platform, () => nativeImage.createFromPath(path.join(here, 'icons', '64x64.png')))
  runDrag(e.sender, { file: paths[0], files: paths, icon }, process.platform)
})

function fail(detail: string) {
  dialog.showErrorBox(APP_NAME, `${TEXT[languageOf(app.getLocale())].startupFailed}\n${detail}`)
  app.exit(1)
}

async function storedDark(url: string): Promise<boolean> {
  try {
    const r = await fetch(new URL('/api/kv/pe%3Aprefs', url), { headers: server ? { cookie: `${SESSION_COOKIE}=${sessionKey}` } : {} })
    if (r.status === 404) return true
    if (r.ok) {
      const theme = (JSON.parse(((await r.json()) as { value: string }).value) as { state?: { theme?: string } }).state?.theme ?? 'dark'
      if (theme === 'dark' || theme === 'light') return theme === 'dark'
    }
  } catch {
  }
  return nativeTheme.shouldUseDarkColors
}

interface WindowState {
  bounds?: Rectangle
  maximized?: boolean
}
const stateFile = path.join(config.appDir, 'window.json')

function readState(): WindowState {
  try {
    const s = JSON.parse(readFileSync(stateFile, 'utf8')) as WindowState
    const b = s.bounds
    if (b && !screen.getAllDisplays().some((d) => b.x < d.workArea.x + d.workArea.width && b.x + b.width > d.workArea.x && b.y >= d.workArea.y - 8 && b.y < d.workArea.y + d.workArea.height)) delete s.bounds
    return s
  } catch {
    return {}
  }
}

async function createWindow(url: string) {
  const dark = await storedDark(url)
  const state = readState()
  const work = screen.getPrimaryDisplay().workAreaSize
  const w = new BrowserWindow({
    title: APP_NAME,
    icon: iconFile(here, process.platform, 'window'),
    ...(state.bounds ?? { width: Math.min(1600, work.width), height: Math.min(1000, work.height) }),
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: dark ? SHELL.dark : SHELL.light,
    ...windowChrome(process.platform, dark ? '#e9ebf1' : '#1a1c26'),
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      additionalArguments: [...(dark ? ['--pe-dark'] : []), ...(MAC ? [`--pe-title-inset-left=${titleBarInsetLeft(process.platform)}`] : [])],
      // Hidden windows run timers once a second; a background-mode window must answer agents at full speed.
      backgroundThrottling: !background,
    },
  })
  w.on('page-title-updated', (e) => e.preventDefault())
  w.once('ready-to-show', () => {
    if (background) {
      // maximize() would show the window.
      maximizeOnShow = !!state.maximized
      return
    }
    if (state.maximized) w.maximize()
    shown = true
    if (process.env.PE_NO_FOCUS === '1') w.showInactive()
    else w.show()
  })
  // Reload keeps the WebContents ID but replaces the page that registered the flush handler.
  w.webContents.on('did-navigate', () => {
    canFlush.delete(w.webContents.id)
    if (closing) finishClose(w, closing.id)
  })
  w.on('close', (e) => {
    if (closeNow) return
    if (closing) return e.preventDefault()
    if (shown)
      try {
        writeFileSync(stateFile, JSON.stringify({ bounds: w.getNormalBounds(), maximized: w.isMaximized() } satisfies WindowState))
      } catch {
      }
    if (background && !quitting) {
      e.preventDefault()
      w.hide()
      return
    }
    if (!canFlush.has(w.webContents.id)) return
    e.preventDefault()
    startClose(w)
  })

  // Keep external content outside the privileged app renderer; open only HTTP(S) links in the system browser.
  const external = (target: string) => {
    if (/^https?:/.test(target)) void shell.openExternal(target)
  }
  w.webContents.setWindowOpenHandler(({ url: target }) => {
    external(target)
    return { action: 'deny' }
  })
  w.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin === origin) return
    e.preventDefault()
    external(target)
  })
  w.webContents.on('context-menu', (_e, params) => {
    const template = editMenuTemplate(params, uiLang ?? languageOf(app.getLocale()))
    if (template) Menu.buildFromTemplate(template).popup({ window: w })
  })
  if (!app.isPackaged)
    w.webContents.on('before-input-event', (e, input) => {
      const action = devShortcut(input, process.platform)
      if (action === 'devtools') w.webContents.toggleDevTools()
      else if (action === 'reload') w.webContents.reload()
      else return
      e.preventDefault()
    })

  await w.loadURL(url)
  return w
}

// Drain backend requests and release the library lock before exiting to avoid interrupting writes.
// Preventing will-quit and later calling app.quit() can leave Electron running indefinitely.
app.on('will-quit', () => {
  dragFiles.clear()
  tray?.destroy()
})
app.on('window-all-closed', () => {
  void (closeServer?.() ?? Promise.resolve()).finally(() => app.quit())
})
