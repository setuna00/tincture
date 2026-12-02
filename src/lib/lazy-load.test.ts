import { expect, it, vi } from 'vitest'
import { lazyLoad } from './lazy-load'

it('shares attempts, drops failures, and retains success', async () => {
  const fetch = vi.fn<() => Promise<number>>().mockRejectedValueOnce(Error('offline')).mockResolvedValue(42)
  const load = lazyLoad(fetch)
  const first = load()
  expect(load()).toBe(first)
  await expect(first).rejects.toThrow('offline')
  const retry = load()
  expect(load()).toBe(retry)
  await expect(retry).resolves.toBe(42)
  expect(load()).toBe(retry)
  expect(fetch).toHaveBeenCalledTimes(2)
})
