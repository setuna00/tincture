import { useRef, type KeyboardEvent } from 'react'
import { isSuggestKey } from '@/lib/suggest-paging'
import type { TagEntry } from '@/types'
import type { TagSuggestState } from './tag-suggest'

type Accept = (tag: TagEntry | undefined, clear: (current: string) => string) => void
type Picks = Pick<TagSuggestState, 'enterPickLatest' | 'pickLatest'>

export async function confirmTagInput(
  key: 'Enter' | 'Tab', text: string, pending: { current: boolean }, suggestions: Picks, accept: Accept,
) {
  if (pending.current || !text.trim()) return
  pending.current = true
  try {
    const result = key === 'Tab' ? suggestions.pickLatest() : suggestions.enterPickLatest()
    accept(result instanceof Promise ? await result : result, (current) => current === text ? '' : current)
  } finally {
    pending.current = false
  }
}

export function useAddTagKeys(
  text: string, setText: (text: string) => void, suggestions: Picks, open: boolean, accept: Accept,
  { literalComma = false, isolate = false } = {},
) {
  const composing = useRef(false)
  const pending = useRef(false)
  return {
    onCompositionStart: () => { composing.current = true },
    onCompositionEnd: () => { composing.current = false },
    onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
      if (composing.current || e.nativeEvent.isComposing) return
      if (isolate && !isSuggestKey(e.key)) e.stopPropagation()
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault()
        accept(undefined, () => '')
      } else if (e.key === 'Enter' || (e.key === 'Tab' && open) || (!literalComma && [',', '，'].includes(e.key))) {
        e.preventDefault()
        void confirmTagInput(e.key === 'Tab' ? 'Tab' : 'Enter', text, pending, suggestions, accept)
      } else if (e.key === 'Escape') {
        setText('')
        e.currentTarget.blur()
      }
    },
  }
}
