import { expect, it } from 'vitest'
import { imageLabel } from './action-meta'

it('uses the version, then the action badge or seed', () => {
  expect(imageLabel({ seed: 0 }, 2)).toBe('v2 seed 0')
  expect(imageLabel({ seed: 42 }, undefined)).toBe('seed 42')
  expect(imageLabel({ seed: 42, label: 'inpaint' }, 3)).toBe('v3 重绘')
})
