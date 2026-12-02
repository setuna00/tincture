import { beforeEach, expect, it } from 'vitest'
import { useUi } from './ui'

beforeEach(() => useUi.setState(useUi.getInitialState()))

it('clears chip selection when focusing a different section and preserves the range anchor', () => {
  const ui = useUi.getState()
  ui.select('a', 'first')
  ui.focusSection('first')
  expect(useUi.getState()).toMatchObject({ selectedChipId: 'a', selectedChipIds: ['a'] })
  ui.focusSection('second')
  expect(useUi.getState()).toMatchObject({ selectedChipId: null, selectedChipIds: [], anchorChipId: 'a', focusSectionId: 'second' })
  ui.selectRange(['a', 'b'], 'a')
  ui.focusSection('second')
  expect(useUi.getState()).toMatchObject({ selectedChipId: null, selectedChipIds: [], anchorChipId: 'a', focusSectionId: 'second' })
})

it('clears only the section when focus is removed', () => {
  const ui = useUi.getState()
  ui.select('a', 'first')
  ui.focusSection(null)
  expect(useUi.getState()).toMatchObject({ selectedChipId: 'a', selectedChipIds: ['a'], focusSectionId: null })
  ui.selectCharacter('char')
  ui.focusSection(null)
  expect(useUi.getState().focusCharacterId).toBe('char')
})
