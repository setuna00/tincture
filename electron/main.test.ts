import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const url = 'http://app.test/'
const app = Object.assign(new EventEmitter(), {
  setName: vi.fn(), setPath: vi.fn(), requestSingleInstanceLock: () => true, whenReady: () => Promise.resolve(),
})
const ipc = Object.assign(new EventEmitter(), {
  handle: (name: string, fn: (...args: unknown[]) => unknown) => handlers.set(name, fn),
})
const handlers = new Map<string, (...args: unknown[]) => unknown>()
const contents = Object.assign(new EventEmitter(), {
  id: 1, send: vi.fn(), setBackgroundThrottling: vi.fn(), setWindowOpenHandler: vi.fn(),
})
const page = { senderFrame: { url }, sender: contents }
class WindowStub extends EventEmitter {
  static fromWebContents = () => win
  webContents = contents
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
vi.mock('electron', () => ({
  app, BrowserWindow: WindowStub, ipcMain: ipc,
  Menu: { setApplicationMenu: vi.fn() },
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
beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'pe-main-test-'))
  vi.stubEnv('PE_APP_DIR', dir)
  vi.stubEnv('PE_LIBRARY_DIR', path.join(dir, 'library'))
  vi.stubEnv('PE_DEV_URL', url)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 404 })))
  await import('./main.ts')
  await vi.waitFor(() => expect(win).toBeDefined())
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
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
