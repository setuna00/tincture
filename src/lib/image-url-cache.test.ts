import { afterEach, expect, it, vi } from 'vitest'
import { refBlob, refImageUrls, saveRefImage } from '@/store/ref-images'
import { assetStore } from '@/store/storage'
import { templateImageUrls } from './template-images'

afterEach(() => vi.restoreAllMocks())

it.each([['reference', refImageUrls], ['template', templateImageUrls]] as const)(
  'evicts idle %s URLs and keeps shared visible images until their last release',
  async (_, cache) => {
    const read = vi.spyOn(assetStore, 'get').mockResolvedValue(new Blob(['image']))
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const first = cache.acquire('visible')
    const second = cache.acquire('visible')
    const visible = await first.ready
    expect(await second.ready).toBe(visible)
    expect(read).toHaveBeenCalledTimes(1)
    first.release()

    const held = Array.from({ length: 64 }, (_, i) => cache.acquire(`held-${i}`))
    await Promise.all(held.map((entry) => entry.ready))
    expect(revoke).not.toHaveBeenCalled()
    second.release()
    expect(revoke).toHaveBeenCalledWith(visible)
    held.forEach((entry) => entry.release())

    const recent = cache.acquire('held-0')
    recent.release()
    const oldest = cache.peek('held-1')
    const extra = cache.acquire('extra')
    await extra.ready
    extra.release()
    expect(revoke).toHaveBeenCalledWith(oldest)
    expect(cache.peek('held-0')).toBeTruthy()
    expect(cache.peek('held-1')).toBeNull()
    const again = cache.acquire('held-1')
    expect(await again.ready).not.toBe(oldest)
    again.release()
  },
)

it('reloads an evicted reference Blob from storage and retains recent reads', async () => {
  const blob = new Blob(['reference'])
  const stored = blob.slice()
  vi.spyOn(assetStore, 'set').mockResolvedValue()
  const read = vi.spyOn(assetStore, 'get').mockResolvedValue(stored)
  for (let i = 0; i < 64; i++) await saveRefImage(`ref-${i}`, blob)
  expect(await refBlob('ref-0')).toBe(blob)
  await saveRefImage('ref-64', blob)
  expect(await refBlob('ref-0')).toBe(blob)
  expect(read).not.toHaveBeenCalled()
  expect(await refBlob('ref-1')).toBe(stored)
  expect(read).toHaveBeenCalledWith('ref-img:ref-1')
})
