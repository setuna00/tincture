import { t as tr } from '@/i18n'
import { emptyDoc } from '@/lib/empty-doc'
import type { Doc } from '@/types'
import { makeSection } from './doc'
import { newDocSettings } from './prefs'

export function newBlankDoc(title = tr('common.untitled')): Doc {
  const doc = emptyDoc(title, newDocSettings())
  doc.base = { prompt: [makeSection(tr('storage.newBlock'), [], 'sky')], uc: [makeSection(tr('storage.negative'), [], 'slate')] }
  return doc
}
