import { expect, it, vi } from 'vitest'
import type { Chip } from '@/types'
import { replaceChipText } from './replace-chip'

const chip: Chip = { id: 'old', text: 'blue eyes', type: 'tag', weight: -2, disabled: true }
const actions = () => ({ updateChip: vi.fn(), replaceChip: vi.fn(), removeChips: vi.fn() })

it.each(['editor', 'inspector'] as const)('replaces all parts in one %s edit', (source) => {
  const a = actions()
  replaceChipText(a, chip, 'red hair, 1::day::, (cloud:1.4), {sky}, Text: a, b', source)
  const [[id, parts]] = a.replaceChip.mock.calls as [[string, Chip[]]]
  expect(id).toBe(chip.id)
  expect(parts.map((p) => p.text)).toEqual(['red hair', 'day', 'cloud', 'sky', 'a, b'])
  expect(parts.map((p) => p.weight)).toEqual([source === 'inspector' ? -2 : 1, source === 'inspector' ? -2 : 1, 1.4, 1.05, 1])
  expect(parts.every((p) => p.disabled === (source === 'inspector'))).toBe(true)
  expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length)
})

it.each(['editor', 'inspector'] as const)('preserves single and empty %s edits', (source) => {
  const a = actions()
  replaceChipText(a, chip, '2::source#smile::', source)
  expect(a.updateChip).toHaveBeenCalledWith('old', {
    text: 'smile', type: 'interaction', interaction: 'source', ...(source === 'editor' && { weight: 2 }),
  })
  replaceChipText(a, chip, 'Text: hello', source)
  expect(a.updateChip).toHaveBeenLastCalledWith('old', expect.objectContaining({ type: 'textrender', weight: 1 }))
  expect(replaceChipText(a, chip, ' , ', source)).toBe(false)
  expect(a.removeChips).toHaveBeenCalledTimes(source === 'editor' ? 1 : 0)
  expect(a.updateChip).toHaveBeenCalledTimes(2)
  expect(a.replaceChip).not.toHaveBeenCalled()
})
