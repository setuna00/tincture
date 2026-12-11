// main.ts on macOS: window chrome, app menu, activate, ⌘Q and drag-out. process.platform is set before the module loads.
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const url = 'http://app.test/'
const app = Object.assign(new EventEmitter(), {
  setName: vi.fn(), setPath: vi.fn(), requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(), getLocale: () => 'zh-CN', quit: vi.fn(),
})
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const ipc = Object.assign(new EventEmitter(), {
  handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
})
const contents = Object.assign(new EventEmitter(), {
  id: 1, send: vi.fn(), setBackgroundThrottling: vi.fn(), setWindowOpenHandler: vi.fn(), startDrag: vi.fn(), isDestroyed: () => false,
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
  close = vi.fn()
  hide = vi.fn()
  show = vi.fn()
  focus = vi.fn()
  setBackgroundColor = vi.fn()
  setTitleBarOverlay = vi.fn()
  isMinimized = () => false
  isDestroyed = () => false
  getNormalBounds = () => ({})
  isMaximized = () => false
  async loadURL() { win = this }
}
class TrayStub { setToolTip = vi.fn(); setContextMenu = vi.fn(); on = vi.fn(); destroy = vi.fn() }
let win: WindowStub
const Menu = { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn((t: unknown) => ({ template: t })) }
const nativeTheme = { themeSource: 'system', shouldUseDarkColors: false }
const image = (name: string, empty = false) => ({ name, isEmpty: () => empty })
const nativeImage = { createEmpty: () => image('empty', true), createFromBuffer: () => image('drawn'), createFromPath: (p: string) => image(p) }
vi.mock('electron', () => ({
  app, BrowserWindow: WindowStub, ipcMain: ipc, Menu, nativeTheme, nativeImage, Tray: TrayStub,
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 900 } }), getAllDisplays: () => [] },
  session: { defaultSession: {
    webRequest: { onBeforeSendHeaders: vi.fn() }, setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
  } },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s),
    decryptStringAsync: async (b: Buffer) => ({ result: b.toString(), shouldReEncrypt: false }), getSelectedStorageBackend: () => 'unknown',
  },
}))

let dir: string
let menuAtStart: unknown
const platform = process.platform
beforeAll(async () => {
  Object.defineProperty(process, 'platform', { value: 'darwin' })
  dir = mkdtempSync(path.join(os.tmpdir(), 'pe-main-mac-test-'))
  vi.stubEnv('PE_APP_DIR', dir)
  vi.stubEnv('PE_LIBRARY_DIR', path.join(dir, 'library'))
  vi.stubEnv('PE_DEV_URL', url)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
  await import('./main.ts')
  await vi.waitFor(() => expect(win).toBeDefined())
  ipc.emit('pe:can-flush', page)
  // Vitest clears mock calls before each test.
  menuAtStart = Menu.setApplicationMenu.mock.lastCall?.[0]
})
afterAll(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

const lastSent = () => contents.send.mock.lastCall?.[0]

it('窗口：红绿灯位置、不设 overlay，页面拿到左边让位 78', () => {
  expect(options.trafficLightPosition).toEqual({ x: 12, y: 10 })
  expect(options).not.toHaveProperty('titleBarOverlay')
  expect((options.webPreferences as { additionalArguments: string[] }).additionalArguments).toContain('--pe-title-inset-left=78')
})

it('有应用菜单，跟页面语言重建', () => {
  expect((menuAtStart as { template: { label: string }[] }).template.map((m) => m.label)).toEqual(['Tincture', '编辑', '窗口'])
  ipc.emit('pe:language', page, 'en')
  expect(Menu.setApplicationMenu).toHaveBeenCalledOnce()
  const template = Menu.buildFromTemplate.mock.lastCall![0] as { label: string }[]
  expect(template.map((m) => m.label)).toEqual(['Tincture', 'Edit', 'Window'])
})

it('主题：不调 setTitleBarOverlay；页面给了设置就设 themeSource，没给不动', () => {
  ipc.emit('pe:theme', page, { shell: '#080910', symbol: '#e9ebf1' })
  expect(nativeTheme.themeSource).toBe('system')
  ipc.emit('pe:theme', page, { shell: '#080910', symbol: '#e9ebf1', mode: 'dark' })
  expect(nativeTheme.themeSource).toBe('dark')
  ipc.emit('pe:theme', page, { shell: '#eff0f4', symbol: '#1a1c26', mode: 'bogus' })
  expect(nativeTheme.themeSource).toBe('dark')
  expect(win.setTitleBarOverlay).not.toHaveBeenCalled()
  expect(win.setBackgroundColor).toHaveBeenLastCalledWith('#eff0f4')
})

it('activate（从 Dock / Finder 再打开）：显示窗口；还在关的话取消关闭', () => {
  app.emit('activate')
  expect(win.show).toHaveBeenCalledOnce()
  win.emit('close', { preventDefault: vi.fn() })
  expect(lastSent()).toBe('pe:before-close')
  app.emit('activate')
  expect(lastSent()).toBe('pe:cancel-close')
  expect(win.show).toHaveBeenCalledTimes(2)
})

it('⌘Q：后台模式下 × 只藏窗口，⌘Q（before-quit）走关窗口流程', () => {
  app.emit('second-instance', {}, ['--background'])
  const hideOnly = { preventDefault: vi.fn() }
  win.emit('close', hideOnly)
  expect(hideOnly.preventDefault).toHaveBeenCalled()
  expect(win.hide).toHaveBeenCalledOnce()
  expect(contents.send).not.toHaveBeenCalledWith('pe:before-close', expect.anything())
  app.emit('before-quit')
  win.emit('close', { preventDefault: vi.fn() })
  expect(lastSent()).toBe('pe:before-close')
  const id = contents.send.mock.lastCall![1]
  ipc.emit('pe:close-ready', page, id)
  expect(win.close).toHaveBeenCalledOnce()
})

it('拖出：页面没画出图标时用程序图标；drag-end 等松手后的第一下鼠标', async () => {
  const file = await handlers.get('pe:drag-write')!(page, { key: 'k', name: 'a', ext: 'png', bytes: new Uint8Array([1]) }) as string
  ipc.emit('pe:drag-start', page, { paths: [file] })
  const icon = contents.startDrag.mock.lastCall![0].icon as { name: string }
  expect(icon.name).toBe(path.join(import.meta.dirname, 'icons', '64x64.png'))
  expect(contents.send).not.toHaveBeenCalledWith('pe:drag-end')
  contents.emit('input-event', {}, { type: 'mouseMove', modifiers: [] })
  expect(lastSent()).toBe('pe:drag-end')
})
