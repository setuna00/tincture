import { afterEach, expect, it, vi } from 'vitest'
import { getWiki } from './wiki'

vi.mock('@/store/storage', () => ({ assetStore: { get: async () => undefined, set: async () => {} } }))
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('shares a wiki request through 429 backoff and caches a subsequent 404', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 })).mockResolvedValueOnce(new Response(null, { status: 404 }))
  vi.stubGlobal('fetch', fetch)
  const result = getWiki('missing')
  expect(getWiki('missing')).toBe(result)
  await vi.advanceTimersByTimeAsync(1999)
  expect(fetch).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  await expect(result).resolves.toEqual({ missing: true })
  await expect(getWiki('missing')).resolves.toEqual({ missing: true })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('reports a network error at once so the retry link shows', async () => {
  const fetch = vi.fn().mockRejectedValue(new TypeError('offline'))
  vi.stubGlobal('fetch', fetch)
  await expect(getWiki('offline')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
