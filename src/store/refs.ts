// NAI allows only one copy of each Vibe Transfer reference image.
import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { TooLargeError } from '@/lib/inflate'
import { modelName, refModelFor } from '@/lib/nai-models'
import { baseImageSize, CHARACTER_REF_DEFAULT, vibeDefaults } from '@/lib/nai-refs'
import type { Doc, DocSettings, RefImage } from '@/types'
import { undoIfUnchanged, type DocStore } from './doc'
import { putRefImage } from './ref-images'

export type RefKind = 'base' | 'vibe' | 'character'

export const useRefFlash = create<{ kind: RefKind | null; n: number }>(() => ({ kind: null, n: 0 }))

const ADDED: Record<RefKind, string> = { get base() { return tr('gen.refs.setBase') }, get vibe() { return tr('gen.refs.addedVibe') }, get character() { return tr('gen.refs.addedPrecise') } }

export function undoReferenceSwitch(store: DocStore, kind: 'vibe' | 'character', before: Doc, after: Doc) {
  undoIfUnchanged(store, after, () => {
    const { doc, updateSettings, applyDoc } = store.getState()
    if (doc.settings === after.settings) {
      applyDoc({ ...doc, settings: before.settings })
      return
    }
    // Appends preserve prior entries. Match by identity so later edits and identical images survive.
    const key = kind === 'vibe' ? 'vibes' : 'characterRefs'
    const appended = new Set<RefImage>(after.settings[key]?.slice(before.settings[key]?.length ?? 0))
    const current = doc.settings[key]
    if (!current?.some((ref) => appended.has(ref))) return
    if (kind === 'vibe') updateSettings({ vibes: doc.settings.vibes?.filter((ref) => !appended.has(ref)) })
    else updateSettings({ characterRefs: doc.settings.characterRefs?.filter((ref) => !appended.has(ref)) })
  })
}

async function readReference(blob: Blob) {
  try {
    return await putRefImage(blob)
  } catch (e) {
    toast.error(tr('editor.intake.cannotReadImage'), e instanceof TooLargeError ? { description: tr('editor.import.fileTooLarge') } : undefined)
  }
}

function duplicateVibe(s: DocSettings, ref: RefImage) {
  if (!s.vibes?.some((v) => v.image === ref.image)) return false
  toast(tr('gen.refs.alreadyVibe'))
  return true
}

export async function replaceReference(store: DocStore, kind: RefKind, target: RefImage, blob: Blob) {
  const key = kind === 'vibe' ? 'vibes' : 'characterRefs'
  const sameImage = (entry: RefImage) => entry.image === target.image
  const hasTwin = kind !== 'base' && store.getState().doc.settings[key]?.some((r) => r !== target && sameImage(r))
  const ref = await readReference(blob)
  if (!ref) return
  const { doc: { settings: s }, updateSettings } = store.getState()
  if (kind === 'base') {
    if (s.baseImage && sameImage(s.baseImage)) updateSettings({ baseImage: ref })
    return
  }
  // Precise references and older Vibe lists can contain identical images.
  const matches = s[key]?.filter(sameImage) ?? []
  const current = matches.find((r) => r === target) ?? (!hasTwin && matches.length === 1 ? matches[0] : undefined)
  if (!current) return
  if (kind === 'vibe') {
    if (duplicateVibe(s, ref)) return
    updateSettings({ vibes: s.vibes?.map((v) => v === current ? { ...v, ...ref, encodedFor: undefined } : v) })
  } else updateSettings({ characterRefs: s.characterRefs?.map((c) => c === current ? { ...c, ...ref } : c) })
}

export async function addReference(store: DocStore, kind: RefKind, blob: Blob) {
  const baseId = store.getState().doc.settings.baseImage?.image
  const ref = await readReference(blob)
  if (!ref) return
  const before = store.getState().doc
  const s = before.settings
  if (kind === 'vibe' && duplicateVibe(s, ref)) return
  let text = ADDED[kind]
  let switched = false
  if (kind === 'base') {
    if (s.baseImage?.image !== baseId) return
    const size = baseImageSize(ref, s.gen)
    store.getState().updateSettings({ baseImage: ref, ...(size ? { gen: { ...s.gen, ...size } } : {}) })
    if (size) text += tr('gen.refs.resized', { v0: size.width, v1: size.height })
  } else {
    const model = refModelFor(s.model, kind)
    switched = model !== s.model
    if (kind === 'vibe') store.getState().updateSettings({ model, vibes: [...(s.vibes ?? []), { ...ref, ...vibeDefaults(model) }] })
    else store.getState().updateSettings({ model, characterRefs: [...(s.characterRefs ?? []), { ...ref, ...CHARACTER_REF_DEFAULT }] })
    if (switched) text += tr('gen.refs.switched', { v0: modelName(model) })
  }
  const after = store.getState().doc
  useRefFlash.setState((f) => ({ kind, n: f.n + 1 }))
  if (!switched || kind === 'base') return void toast(text)
  const undo = () => undoReferenceSwitch(store, kind, before, after)
  toast(text, { action: { label: tr('common.undo'), onClick: undo } })
}
