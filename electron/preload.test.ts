import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('acknowledges only close attempts whose renderer confirms the writes drained', async () => {
  const send = vi.fn()
  const on = vi.fn()
  const exposeInMainWorld = vi.fn()
  const error = vi.fn()
  runInNewContext(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    require: () => ({ ipcRenderer: { send, on }, contextBridge: { exposeInMainWorld } }),
    process: { argv: [] },
    console: { error },
  })
  const flush = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('flush failed')).mockResolvedValueOnce(true)
  const cancel = vi.fn()
  exposeInMainWorld.mock.calls[0][1].onBeforeClose(flush, cancel)
  const handler = (name: string) => on.mock.calls.find(([event]) => event === name)?.[1]
  const close = handler('pe:before-close')
  handler('pe:cancel-close')()
  expect(cancel).toHaveBeenCalledOnce()
  await close({}, 1)
  await close({}, 2)
  await close({}, 3)
  expect(send.mock.calls).toEqual([['pe:can-flush'], ['pe:close-ready', 3]])
  expect(error).toHaveBeenCalledOnce()
})

it.each([
  ['win32', 'win'],
  ['darwin', 'mac'],
  ['linux', 'linux'],
])('tells the page which platform it runs on: %s → %s', (platform, expected) => {
  const exposeInMainWorld = vi.fn()
  runInNewContext(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    require: () => ({ ipcRenderer: { send: vi.fn(), on: vi.fn() }, contextBridge: { exposeInMainWorld } }),
    process: { argv: [], platform },
  })
  expect(exposeInMainWorld.mock.calls[0][1].platform).toBe(expected)
})

it.each([
  [['--pe-title-inset-left=78'], 78],
  [['--pe-title-inset-left=0'], 0],
  [[], 0],
])('passes the left title-bar inset from the main process: %j → %d', (argv, expected) => {
  const exposeInMainWorld = vi.fn()
  runInNewContext(readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    require: () => ({ ipcRenderer: { send: vi.fn(), on: vi.fn() }, contextBridge: { exposeInMainWorld } }),
    process: { argv, platform: 'darwin' },
  })
  expect(exposeInMainWorld.mock.calls[0][1].titleBarInsetLeft).toBe(expected)
})
