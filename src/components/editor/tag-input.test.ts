import { expect, it, vi } from 'vitest'
import type { TagEntry } from '@/types'
import { confirmTagInput } from './use-add-tag-keys'

it.each(['Enter', 'Tab'] as const)('%s 等待当前查询时只添加一次并保留新输入', async (key) => {
  let resolve!: (tag?: TagEntry) => void
  const pick = vi.fn(() => new Promise<TagEntry | undefined>((done) => { resolve = done }))
  const other = vi.fn(() => undefined)
  const suggestions = key === 'Tab' ? { pickLatest: pick, enterPickLatest: other } : { pickLatest: other, enterPickLatest: pick }
  const pending = { current: false }
  const added: string[] = []
  const captured = '红发'
  let text = captured
  const add = (tag: TagEntry | undefined, clear: (current: string) => string) => {
    added.push(tag?.name ?? captured)
    text = clear(text)
  }
  const first = confirmTagInput(key, text, pending, suggestions, add)
  void confirmTagInput(key, text, pending, suggestions, add)
  text = 'long hair'
  expect(pick).toHaveBeenCalledTimes(1)
  expect(other).not.toHaveBeenCalled()
  expect(added).toEqual([])
  resolve(key === 'Tab' ? { name: 'red hair', category: 'general', zh: '', count: 1 } : undefined)
  await first
  expect(added).toEqual([key === 'Tab' ? 'red hair' : captured])
  expect(text).toBe('long hair')
  await confirmTagInput(key, text, pending, { pickLatest: other, enterPickLatest: other }, add)
  expect(text).toBe('')
})

it('查询失败后可再次确认', async () => {
  const pending = { current: false }
  const suggestions = { pickLatest: vi.fn(), enterPickLatest: () => Promise.reject(new Error('search failed')) }
  await expect(confirmTagInput('Enter', 'red', pending, suggestions, vi.fn()))
    .rejects.toThrow('search failed')
  expect(pending.current).toBe(false)
})
