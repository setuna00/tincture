import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { genButtonShown, registerGenFooter } from './gen-footer'

const footer = (rects: number) => ({
  querySelector: () => ({ getClientRects: () => ({ length: rects }) }),
}) as unknown as HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 768 }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('waits for the requested tab and releases its timeout on registration', async () => {
  const waiting = genButtonShown('target')
  const previous = registerGenFooter('previous', footer(1))
  const target = registerGenFooter('target', footer(1))
  previous()
  expect(await waiting).toBe(true)
  expect(await genButtonShown('target')).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  target()
  const missing = genButtonShown('target')
  await vi.runAllTimersAsync()
  expect(await missing).toBe(false)
})

it.each([[767, 1], [768, 0]])('falls back at width %i with %i button rects', async (width, rects) => {
  window.innerWidth = width
  const unregister = registerGenFooter('target', footer(rects))
  const waiting = genButtonShown('target')
  await vi.runAllTimersAsync()
  expect(await waiting).toBe(false)
  unregister()
})
