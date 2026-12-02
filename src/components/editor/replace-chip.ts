import { parsePrompt, toChip } from '@/lib/nai'
import type { DocActions } from '@/store/doc'
import type { Chip } from '@/types'

export function replaceChipText(actions: Pick<DocActions, 'updateChip' | 'removeChips' | 'replaceChip'>, chip: Chip, value: string, source: 'editor' | 'inspector') {
  const inspector = source === 'inspector'
  const parsed = parsePrompt(value)
  if (!parsed.length) {
    if (!inspector) actions.removeChips([chip.id])
    return false
  }
  if (parsed.length === 1) {
    const p = parsed[0]
    const patch: Partial<Chip> = {
      text: p.text,
      type: p.type,
      interaction: p.interaction ?? (inspector && p.type === 'interaction' ? chip.interaction : undefined),
    }
    if (p.type === 'textrender') patch.weight = 1
    else if (!inspector) patch.weight = p.weight === 1 ? chip.weight : p.weight
    actions.updateChip(chip.id, patch)
  } else {
    // The inspector promises "weight unchanged": parts without a weight of their own keep the old one.
    actions.replaceChip(chip.id, parsed.map((p) => {
      const next = toChip(p)
      if (!inspector) return next
      return { ...next, disabled: chip.disabled, weight: p.weight === 1 && p.type !== 'textrender' ? chip.weight : p.weight }
    }))
  }
  return true
}
