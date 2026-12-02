import type { Doc } from '@/types'
import { newBlankDoc } from '@/store/new-doc'
import { blankDoc } from '@/store/sample'
import { emptyDoc } from './empty-doc'

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const bb = b as unknown[]
    return a.length === bb.length && a.every((x, i) => sameValue(x, bb[i]))
  }
  const ao = a as Record<string, unknown>
  const bo = b as Record<string, unknown>
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)])
  for (const k of keys) if (!sameValue(ao[k], bo[k])) return false
  return true
}

/** Template link state (edited flag, base sections) is derived bookkeeping, recomputed on open; it alone never makes a document unsaved. */
const linkFree = (chars: Doc['characters']) => chars.map(({ templateEdited: _e, baseSections: _b, ...c }) => c)

export function sameDocContent(a: Doc, b: Doc): boolean {
  return a.meta.title === b.meta.title && sameValue(a.base, b.base) && (a.characters === b.characters || sameValue(linkFree(a.characters), linkFree(b.characters))) && sameValue(a.settings, b.settings)
}

export const hasChips = (d: Doc) => [...d.base.prompt, ...d.base.uc, ...d.characters.flatMap((c) => [...c.prompt, ...c.uc])].some((s) => s.chips.length > 0)

export function isUnsaved(doc: Doc, saved: Doc | undefined): boolean {
  if (saved) return !sameDocContent(doc, saved)
  // The start page uses one prompt section; the startup and fallback documents use three.
  const blank = doc.base.prompt.length > 1 ? blankDoc() : newBlankDoc()
  blank.settings = doc.meta.blankSettings ?? blank.settings
  if (!doc.base.prompt.length && !doc.base.uc.length) {
    // Image intake can open a document before it adds any sections or references.
    return !sameDocContent(doc, emptyDoc(blank.meta.title, blank.settings))
  }
  // A new document gets fresh section IDs even when its content is identical.
  for (const field of ['prompt', 'uc'] as const) {
    blank.base[field].forEach((section, i) => { section.id = doc.base[field][i]?.id ?? section.id })
  }
  return !sameDocContent(doc, blank)
}
