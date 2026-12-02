import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { toast } from 'sonner'
import { findAiJson } from '@/lib/ai-doc'
import { isTextBlock, looksLikePromptString, newId, parsePrompt, toChip } from '@/lib/nai'
import { useActions } from '@/store/context'
import { useUi } from '@/store/ui'
import type { Chip, TagEntry } from '@/types'
import { TagSuggest, useTagSuggest } from './tag-suggest'
import { useAddTagKeys } from './use-add-tag-keys'

export function tagToChip(tag: TagEntry): Chip {
  return { id: newId('c'), text: tag.name, type: tag.category === 'artist' ? 'artist' : 'tag', weight: 1, disabled: false }
}

export function TagInput({ sectionId }: { sectionId: string }) {
  useTranslation()
  const actions = useActions()
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const s = useTagSuggest(q)
  const open = focused && s.searching && s.results.length > 0

  const add = (chips: Chip[], nextText: string | ((current: string) => string) = '') => {
    if (!chips.length) return
    actions.addChips(sectionId, chips)
    setQ(nextText)
  }

  const accept = (tag?: TagEntry, clear?: (current: string) => string) =>
    add(tag ? [tagToChip(tag)] : parsePrompt(q).map(toChip), clear)
  const keys = useAddTagKeys(q, setQ, s, open, accept, { literalComma: isTextBlock(q) })

  return (
    <TagSuggest
      s={s}
      open={focused}
      onPick={accept}
      hints={
        <>
          <span>{tr('settings.selectSuggestion')}</span>
          <span>{tr('settings.completeEnglish')}</span>
        </>
      }
    >
      <input
        className="tag-input"
        data-testid="tag-input"
        placeholder="+ tag"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => {
          setFocused(true)
          useUi.getState().focusSection(sectionId)
        }}
        onBlur={() => setFocused(false)}
        {...keys}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (findAiJson(text)) return
          if (!looksLikePromptString(text)) return
          e.preventDefault()
          const chips = parsePrompt(text).map(toChip)
          add(chips)
          toast.success(tr('editor.tagInput.splitIntoTags', { count: chips.length }))
        }}
      />
    </TagSuggest>
  )
}
