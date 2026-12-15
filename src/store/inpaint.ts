import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { readPixels } from '@/lib/inpaint-image'
import { inpaintModelId, maskEmpty, newMask, prefillTransparent, type Mask, type Pixels } from '@/lib/nai-inpaint'
import { imageBlob, useGen, type GenImage, type GenResult } from './gen'
import { getDocStore } from './tabs'

export type InpaintTool = 'draw' | 'erase' | 'bucket' | 'wand' | 'pen' | 'lasso'

export interface InpaintSession {
  mask: Mask
  undo: Uint8Array[]
  redo: Uint8Array[]
  prefill: Uint8Array | null
}

interface InpaintState {
  /** The mask canvas. It only edits the mask; rolling happens from the footer while the image area is in the inpaint state. */
  open: { tabId: string; docId: string; img: GenImage; px: Pixels } | null
  /** Inpaint state of the image area, per document: the source every roll redraws. */
  active: Record<string, GenImage | undefined>
  /** The image area shows the source instead of the selected image while the selection is still `sel`. */
  swap: { docId: string; sel: string } | null
  /** Which mask each inpaint result was rolled with (a hash), for this run of the program: rolls with the same source and mask read as one run. */
  maskKeys: Record<string, string>
  tool: InpaintTool
  /** Diameter is in source-image pixels and must be a multiple of 16. */
  size: number
  tol: number
  strength: number
  hide: boolean
  rev: number
}

export const useInpaint = create<InpaintState>()(() => ({ open: null, active: {}, swap: null, maskKeys: {}, tool: 'draw', size: 32, tol: 32, strength: 1, hide: false, rev: 0 }))

export const SIZE_RANGE = [16, 256] as const
export const TOL_RANGE = [0, 255] as const

// Masks live per source image for this run of the program only, like the inpaint state itself.
const sessions = new Map<string, InpaintSession>()
const UNDO_MAX = 100
/** How the mask looked when the canvas opened, so Exit can drop this visit's changes. null = the session was created by this visit. */
let entry: { grid: Uint8Array; undo: Uint8Array[]; redo: Uint8Array[] } | null = null

export const maskOf = (id: string): InpaintSession | null => sessions.get(id) ?? null

export const currentSession = (): InpaintSession | null => {
  const o = useInpaint.getState().open
  return o ? maskOf(o.img.id) : null
}

const inpaintBusy = () => useInpaint.getState().open || useGen.getState().running

export async function openInpaint(tabId: string, docId: string, img: GenImage) {
  if (inpaintBusy()) return
  if (!inpaintModelId(getDocStore(tabId).getState().doc.settings)) return
  const px = await readPixels(await imageBlob(img))
  if (inpaintBusy()) return
  let prefilled = false
  const had = sessions.get(img.id)
  if (had) entry = { grid: had.mask.grid.slice(), undo: [...had.undo], redo: [...had.redo] }
  else {
    entry = null
    const mask = newMask(px.width, px.height)
    prefilled = prefillTransparent(mask, px)
    sessions.set(img.id, { mask, undo: [], redo: [], prefill: prefilled ? mask.grid.slice() : null })
  }
  useInpaint.setState((st) => ({ open: { tabId, docId, img, px }, hide: false, rev: st.rev + 1 }))
  if (prefilled) toast(tr('gen.inpaint.prefilled'), { id: 'inpaint-prefill' })
}

/** Exit: this visit's mask changes are dropped; a first visit leaves no mask and no inpaint state behind. */
export function closeInpaint() {
  const o = useInpaint.getState().open
  if (!o) return
  const s = sessions.get(o.img.id)
  if (s && entry) {
    s.mask.grid.set(entry.grid)
    s.undo = entry.undo
    s.redo = entry.redo
  } else if (!entry && useInpaint.getState().active[o.docId]?.id !== o.img.id) sessions.delete(o.img.id)
  entry = null
  useInpaint.setState((st) => ({ open: null, rev: st.rev + 1 }))
}

/** Done: keep the mask and put the image area into (or keep it in) the inpaint state with this image as the source. */
export function finishInpaint() {
  const o = useInpaint.getState().open
  const s = currentSession()
  if (!o || !s || maskEmpty(s.mask)) return
  entry = null
  useInpaint.setState((st) => ({ open: null, active: { ...st.active, [o.docId]: o.img }, rev: st.rev + 1 }))
}

/** End inpainting: back to plain generating; the big image stays on whatever is being viewed. */
export function endInpaint(docId: string) {
  useInpaint.setState((st) => ({ active: { ...st.active, [docId]: undefined }, swap: st.swap?.docId === docId ? null : st.swap }))
}

export function toggleSwap(docId: string, sel: string) {
  useInpaint.setState((st) => ({ swap: st.swap?.docId === docId && st.swap.sel === sel ? null : { docId, sel } }))
}

export const markMaskChanged = () => useInpaint.setState((st) => ({ rev: st.rev + 1 }))

export function editMask(f: (m: Mask) => void) {
  const s = currentSession()
  if (!s) return
  const before = s.mask.grid.slice()
  f(s.mask)
  if (before.every((x, i) => x === s.mask.grid[i])) return
  s.undo.push(before)
  if (s.undo.length > UNDO_MAX) s.undo.shift()
  s.redo = []
  markMaskChanged()
}

export function beginStroke() {
  const s = currentSession()
  if (!s) return
  s.undo.push(s.mask.grid.slice())
  if (s.undo.length > UNDO_MAX) s.undo.shift()
}
export function endStroke() {
  const s = currentSession()
  if (!s) return
  const last = s.undo[s.undo.length - 1]
  if (last && last.every((x, i) => x === s.mask.grid[i])) s.undo.pop()
  else s.redo = []
  markMaskChanged()
}

export function undoMask() {
  const s = currentSession()
  if (!s?.undo.length) return
  s.redo.push(s.mask.grid.slice())
  s.mask.grid.set(s.undo.pop()!)
  markMaskChanged()
}
export function redoMask() {
  const s = currentSession()
  if (!s?.redo.length) return
  s.undo.push(s.mask.grid.slice())
  s.mask.grid.set(s.redo.pop()!)
  markMaskChanged()
}

/** Roll the inpaint state of this document once more: same source, same mask, the editor's current prompt. */
export async function runInpaint(tabId: string, docId: string, maxAnlas?: number): Promise<GenResult | null> {
  const source = useInpaint.getState().active[docId]
  const s = source && sessions.get(source.id)
  if (!source || !s || maskEmpty(s.mask) || useInpaint.getState().open) return null
  const { strength } = useInpaint.getState()
  const grid = s.mask.grid.slice()
  const result = await useGen.getState().generate(tabId, { source, mask: { ...s.mask, grid }, prefill: s.prefill, strength }, maxAnlas)
  if (result.images.length) {
    const key = maskHash(grid)
    useInpaint.setState((st) => ({ maskKeys: { ...st.maskKeys, ...Object.fromEntries(result.images.map((x) => [x.id, key])) } }))
  }
  return result
}

function maskHash(grid: Uint8Array) {
  let h = 0x811c9dc5
  for (let i = 0; i < grid.length; i++) h = Math.imul(h ^ grid[i] ^ (i & 0xff), 0x01000193)
  return `${grid.length}:${(h >>> 0).toString(36)}`
}
