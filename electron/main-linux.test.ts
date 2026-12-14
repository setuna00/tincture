// main.ts on Linux: desktop name and Wayland IME before ready, overlay window with PNG icon, no app menu, drag-out.
// process.platform is set before the module loads.
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const url = 'http://app.test/'
const app = Object.assign(new EventEmitter(), {
  setName: vi.fn(), setPath: vi.fn(), requestSingleInstanceLock: () => true, whenReady: vi.fn(() => Promise.resolve()), getLocale: () => 'zh-CN', quit: vi.fn(),
  setDesktopName: vi.fn(), commandLine: { appendSwitch: vi.fn() },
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
let win: WindowStub
const Menu = { setApplicationMenu: vi.fn(), buildFromTemplate: vi.fn() }
const image = (name: string, empty = false) => ({ name, isEmpty: () => empty })
const nativeImage = { createEmpty: () => image('empty', true), createFromBuffer: () => image('drawn'), createFromPath: (p: string) => image(p) }
vi.mock('electron', () => ({
  app, BrowserWindow: WindowStub, ipcMain: ipc, Menu, nativeTheme: { themeSource: 'system', shouldUseDarkColors: false }, nativeImage,
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1200, height: 900 } }), getAllDisplays: () => [] },
  session: { defaultSession: {
    webRequest: { onBeforeSendHeaders: vi.fn() }, setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn(),
  } },
  safeStorage: {
    isAsyncEncryptionAvailable: async () => true, encryptStringAsync: async (s: string) => Buffer.from(s),
    decryptStringAsync: async (b: Buffer) => ({ result: b.toString(), shouldReEncrypt: false }), getSelectedStorageBackend: () => 'basic_text',
  },
}))

let dir: string
let menuAtStart: unknown
let order: { desktopName: number; ime: number; ready: number }
const platform = process.platform
beforeAll(async () => {
  Object.defineProperty(process, 'platform', { value: 'linux' })
  dir = mkdtempSync(path.join(os.tmpdir(), 'pe-main-linux-test-'))
  vi.stubEnv('PE_APP_DIR', dir)
  vi.stubEnv('PE_LIBRARY_DIR', path.join(dir, 'library'))
  vi.stubEnv('PE_DEV_URL', url)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
  await import('./main.ts')
  await vi.waitFor(() => expect(win).toBeDefined())
  // Vitest clears mock calls before each test.
  menuAtStart = Menu.setApplicationMenu.mock.lastCall
  order = {
    desktopName: app.setDesktopName.mock.invocationCallOrder[0],
    ime: app.commandLine.appendSwitch.mock.invocationCallOrder[0],
    ready: app.whenReady.mock.invocationCallOrder[0],
  }
})
afterAll(() => {
  Object.defineProperty(process, 'platform', { value: platform })
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

it('ready 之前设好 desktop 名和 Wayland 输入法', () => {
  expect(order.desktopName).toBeLessThan(order.ready)
  expect(order.ime).toBeLessThan(order.ready)
})

it('窗口：右上角 overlay、PNG 图标、没有应用菜单', () => {
  expect(options.titleBarOverlay).toEqual({ color: '#00000000', symbolColor: '#e9ebf1', height: 36 })
  expect(options).not.toHaveProperty('trafficLightPosition')
  expect(options.icon).toBe(path.join(import.meta.dirname, 'icons', '256x256.png'))
  expect(menuAtStart).toEqual([null])
  expect(app.listenerCount('activate')).toBe(0)
})

it('没有钥匙串（basic_text）：token 不存', async () => {
  await expect(handlers.get('pe:token-set')!(page, 'pst-linux')).rejects.toThrow('系统加密不可用')
  expect(await handlers.get('pe:token-get')!(page)).toBe('')
})

it('拖出：页面没画出图标时用程序图标；startDrag 返回就发 drag-end', async () => {
  const file = await handlers.get('pe:drag-write')!(page, { key: 'k', name: 'a', ext: 'png', bytes: new Uint8Array([1]) }) as string
  ipc.emit('pe:drag-start', page, { paths: [file] })
  const icon = contents.startDrag.mock.lastCall![0].icon as { name: string }
  expect(icon.name).toBe(path.join(import.meta.dirname, 'icons', '64x64.png'))
  expect(contents.send).toHaveBeenLastCalledWith('pe:drag-end')
  expect(contents.listenerCount('input-event')).toBe(0)
})
