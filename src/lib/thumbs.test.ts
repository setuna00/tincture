import { expect, it, vi } from 'vitest'

const worker = vi.hoisted(() => ({ postMessage: vi.fn(), terminate: vi.fn(), onerror: () => {}, onmessageerror: () => {} }))
vi.mock('./thumb.worker?worker&inline', () => ({ default: class { constructor() { return worker } } }))
vi.mock('./thumb-core', () => ({ makeThumb: vi.fn(async (b: Blob) => b) }))
vi.mock('@/store/storage', () => ({ assetStore: { get: async () => undefined, set: async () => {} } }))

it.each(['onerror', 'onmessageerror'] as const)('%s recovers pending and queued thumbnails', async (event) => {
  vi.resetModules()
  vi.clearAllMocks()
  const { wantThumb } = await import('./thumbs')
  const { makeThumb } = await import('./thumb-core')
  const blobs = ['a', 'b', 'c'].map((s) => new Blob([s]))
  const pending = blobs.map((b, i) => new Promise<string | null>((done) => wantThumb(String(i), async () => b, done)))
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2))
  worker[event]()
  expect(await Promise.all(pending)).toEqual(blobs.map(() => expect.stringMatching(/^blob:/)))
  expect(worker.terminate).toHaveBeenCalledTimes(1)
  expect(worker.postMessage).toHaveBeenCalledTimes(2)
  for (const blob of blobs) expect(makeThumb).toHaveBeenCalledWith(blob)
})
