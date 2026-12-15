import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const url = 'http://app.test/'
const app = Object.assign(new EventEmitter(), {
  setName: vi.fn(), setPath: vi.fn(), requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), relaunch: vi.fn(), quit: vi.fn(),
})
const ipc = Object.assign(new EventEmitter(), {
  handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
})
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const contents = Object.assign(new EventEmitter(), {
  id: 1, send: vi.fn(), setBackgroundThrottling: vi.fn(), setWindowOpenHandler: vi.fn(),
})
const page = { senderFrame: { url }, sender: contents }
let options: Record<string, unknown> = {}
class WindowStub extends EventEmitter {
  static fromWebContents = () => win
  webContents = contents
  constructor(o: Record<string, unknown>) {
    super()
    options = o
  }
  setBackgroundColor = vi.fn()
  setTitleBarOverlay = vi.fn()
  close = vi.fn()
  hide = vi.fn()
  show = vi.fn()
  focus = vi.fn()
  isMinimized = () => false
  isDestroyed = () => false
  getNormalBounds = () => ({})
  isMaximized = () => false
  async loadURL() { win = this }
}
let win: WindowStub
const Menu = { setApplicationMenu: vi.fn() }
const nativeTheme = { themeSource: 'system' }
vi.mock('electron', () => ({
  app, BrowserWindow: WindowStub, ipcMain: ipc,
  Menu,
  nativeTheme,
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 900 } }) },
  session: { defaultSession: {
    webRequest: { onBeforeSendHeaders: vi.fn() }, setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
  } },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => Buffer.from(s.split('').reverse().join('')),
    decryptStringAsync: async (b: Buffer) => ({ result: b.toString().split('').reverse().join(''), shouldReEncrypt: false }),
    getSelectedStorageBackend: () => 'unknown',
  },
}))

let dir: string
let menuAtStart: unknown[] | undefined
beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pe-main-test-'))
  vi.stubEnv('PE_APP_DIR', dir)
  vi.stubEnv('PE_LIBRARY_DIR', path.join(dir, 'library'))
  vi.stubEnv('PE_DEV_URL', url)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
  await import('./main.ts')
  await vi.waitFor(() => expect(win).toBeDefined())
  // Vitest clears mock calls before each test.
  menuAtStart = Menu.setApplicationMenu.mock.lastCall
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('requires the new page to register its own flush handler after reload', () => {
  ipc.emit('pe:can-flush', page)
  contents.emit('did-navigate-in-page')
  const preventDefault = vi.fn()
  win.emit('close', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  app.emit('second-instance', {}, [])
  contents.emit('did-navigate')
  contents.send.mockClear()
  win.emit('close', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(contents.send).not.toHaveBeenCalled()
})

it('ignores a late acknowledgement after reopening and closing again', () => {
  ipc.emit('pe:can-flush', page)
  const startClose = () => {
    win.emit('close', { preventDefault: vi.fn() })
    const [name, id] = contents.send.mock.lastCall!
    expect(name).toBe('pe:before-close')
    return id
  }
  const first = startClose()
  app.emit('second-instance', {}, [])
  const second = startClose()
  expect(second).not.toBe(first)
  ipc.emit('pe:close-ready', page, first)
  expect(win.close).not.toHaveBeenCalled()
  ipc.emit('pe:close-ready', page, second)
  expect(win.close).toHaveBeenCalledTimes(1)
})

it.each(['token', 'ai-keys'])('protects %s IPC reads and writes from foreign or missing frames', async (key) => {
  const get = handlers.get(`pe:${key}-get`)!
  const set = handlers.get(`pe:${key}-set`)!
  await set(page, 'saved-value')
  expect(await get(page)).toBe('saved-value')
  for (const sender of [{ senderFrame: { url: 'https://app.test/' } }, {}]) {
    expect(await get(sender)).toBe('')
    expect(() => set(sender, 'replacement')).toThrow('不认这个请求')
    expect(await get(page)).toBe('saved-value')
  }
})

it('Windows：窗口按钮照旧是 overlay，没有应用菜单，不听 activate，主题只改 overlay', () => {
  expect(options.titleBarOverlay).toEqual({ color: '#00000000', symbolColor: '#e9ebf1', height: 36 })
  expect(options).not.toHaveProperty('trafficLightPosition')
  expect((options.webPreferences as { additionalArguments: string[] }).additionalArguments).toEqual(['--pe-dark'])
  expect(menuAtStart).toEqual([null])
  expect(app.listenerCount('activate')).toBe(0)
  expect(app.listenerCount('before-quit')).toBe(0)
  ipc.emit('pe:theme', page, { shell: '#eff0f4', symbol: '#1a1c26', mode: 'light' })
  expect(win.setTitleBarOverlay).toHaveBeenCalledWith({ color: '#00000000', symbolColor: '#1a1c26', height: 36 })
  expect(nativeTheme.themeSource).toBe('system')
})

it('窗口已关掉、程序还在退出时再打开：等退出后重新启动一次（带 --background 就照带），不碰销毁的窗口', async () => {
  const destroyed = vi.spyOn(win, 'isDestroyed').mockReturnValue(true)
  const show = vi.spyOn(win, 'show')
  app.emit('second-instance', {}, ['tincture', '--background'])
  app.emit('second-instance', {}, ['tincture'])
  expect(app.relaunch).toHaveBeenCalledExactlyOnceWith({ args: [...process.argv.slice(1).filter((a) => a !== '--background'), '--background'] })
  expect(show).not.toHaveBeenCalled()
  destroyed.mockRestore()
  // Dev mode has no built-in backend: the app quits right away once the last window is gone.
  app.emit('window-all-closed')
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce())
})
