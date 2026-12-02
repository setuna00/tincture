import { afterEach, expect, it, vi } from 'vitest'
import { isDarkTheme } from './theme'

afterEach(() => vi.unstubAllGlobals())

it('honors forced and explicit themes before consulting the system preference', () => {
  const matchMedia = vi.fn(() => ({ matches: false }))
  vi.stubGlobal('window', { matchMedia })
  expect(isDarkTheme('system', 'dark')).toBe(true)
  expect(isDarkTheme('dark', 'light')).toBe(false)
  expect(isDarkTheme('dark', null)).toBe(true)
  expect(isDarkTheme('light', null)).toBe(false)
  expect(matchMedia).not.toHaveBeenCalled()
  expect(isDarkTheme('system', null)).toBe(false)
  matchMedia.mockReturnValue({ matches: true })
  expect(isDarkTheme('system', '')).toBe(true)
  expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)')
})
