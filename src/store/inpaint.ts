import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { create } from 'zustand'
import { readPixels } from '@/lib/inpaint-image'
import { inpaintModelId, maskEmpty, newMask, prefillTransparent, type Mask, type Pixels } from '@/lib/nai-inpaint'
import { imageBlob, useGen, type GenImage } from './gen'
import { getDocStore } from './tabs'

export type InpaintTool = 'draw' | 'erase' | 'bucket' | 'wand' | 'pen' | 'lasso'

export interface InpaintSession {
  mask: Mask
  undo: Uint8Array[]
  redo: Uint8Array[]
  prefill: Uint8Array | null
}

interface InpaintState {
  open: { tabId: string; docId: string; img: GenImage; px: Pixels } | null
  tool: InpaintTool
  /** Diameter is in source-image pixels and must be a multiple of 16. */
  size: number
  tol: number
  strength: number
  hide: boolean
  rev: number
}

export const useInpaint = create<InpaintState>()(() => ({ open: null, tool: 'draw', size: 32, tol: 32, strength: 1, hide: false, rev: 0 }))

export const SIZE_RANGE = [16, 256] as const
export const TOL_RANGE = [0, 255] as const

const sessions = new Map<string, InpaintSession>()
const UNDO_MAX = 100

export const currentSession = (): InpaintSession | null => {
  const o = useInpaint.getState().open
  return o ? (sessions.get(o.img.id) ?? null) : null
}

const inpaintBusy = () => useInpaint.getState().open || useGen.getState().running

export async function openInpaint(tabId: string, docId: string, img: GenImage) {
  if (inpaintBusy()) return
  if (!inpaintModelId(getDocStore(tabId).getState().doc.settings)) return
  const px = await readPixels(await imageBlob(img))
  if (inpaintBusy()) return
  let prefilled = false
  if (!sessions.has(img.id)) {
    const mask = newMask(px.width, px.height)
    prefilled = prefillTransparent(mask, px)
    sessions.set(img.id, { mask, undo: [], redo: [], prefill: prefilled ? mask.grid.slice() : null })
  }
  useInpaint.setState((st) => ({ open: { tabId, docId, img, px }, hide: false, rev: st.rev + 1 }))
  if (prefilled) toast(tr('gen.inpaint.prefilled'), { id: 'inpaint-prefill' })
}

export const closeInpaint = () => useInpaint.setState({ open: null })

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

export async function runInpaint() {
  const o = useInpaint.getState().open
  const s = currentSession()
  if (!o || !s || maskEmpty(s.mask)) return
  const { tabId, docId, img } = o
  const { strength } = useInpaint.getState()
  closeInpaint()
  const before = new Set((useGen.getState().history[docId] ?? []).map((x) => x.id))
  await useGen.getState().generate(tabId, { source: img, mask: { ...s.mask, grid: s.mask.grid.slice() }, prefill: s.prefill, strength })
  if ((useGen.getState().history[docId] ?? []).some((x) => !before.has(x.id) && x.sourceId === img.id)) sessions.delete(img.id)
}
