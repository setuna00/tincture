import { expect, it } from 'vitest'
import { recInsertionIndex } from './rec-insertion'

const chips = [{ id: 'anchor' }, { id: 'remembered' }, { id: 'tail' }]

it('inserts after the remembered chip', () => {
  expect(recInsertionIndex(chips, 'anchor', 'remembered')).toBe(2)
})

it('falls back to the anchor when the remembered chip is gone', () => {
  expect(recInsertionIndex(chips, 'anchor', 'gone')).toBe(1)
})

it('appends when both chips are gone', () => {
  expect(recInsertionIndex(chips, 'removed', 'gone')).toBeUndefined()
})
