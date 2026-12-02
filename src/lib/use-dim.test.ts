import { afterEach, expect, it, vi } from 'vitest'
import { acquireDim } from './use-dim'

afterEach(() => vi.unstubAllGlobals())

it.each([0, 1])('keeps data-dim until both layers close (close layer %i first)', (first) => {
  const dataset = {}
  vi.stubGlobal('document', { documentElement: { dataset } })
  const close = [acquireDim(), acquireDim()]
  expect(dataset).toHaveProperty('dim', '')
  close[first]()
  expect(dataset).toHaveProperty('dim', '')
  close[1 - first]()
  expect(dataset).not.toHaveProperty('dim')
})
