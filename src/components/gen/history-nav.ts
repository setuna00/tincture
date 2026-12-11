import { t as tr } from '@/i18n'
import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { useMarks } from '@/store/gallery-marks'
import { stripFollow, useGen, type GenImage, type Running } from '@/store/gen'
import { getDocStore } from '@/store/tabs'
import { findVersion, imageVersion, useVersions, type DocVersion } from '@/store/versions'

export const importLabel = () => tr('editor.imageIntake.importPrompt')

export const byOldest = (a: GenImage, b: GenImage) => a.createdAt - b.createdAt || a.index - b.index

/** Manual opens and closes of strip segments, per document and segment key, for this run of the program only. */
export const useHistoryFold = create<{ byDoc: Record<string, Record<string, boolean> | undefined> }>(() => ({ byDoc: {} }))

export function setFold(docId: string, key: string, open: boolean | undefined) {
  useHistoryFold.setState((s) => {
    const next = { ...s.byDoc[docId] }
    if (open === undefined) delete next[key]
    else next[key] = open
    return { byDoc: { ...s.byDoc, [docId]: next } }
  })
}

export const importKey = (id: string) => `import:${id}`

export function useHistoryMenu(list: GenImage[] | undefined, versions: DocVersion[] | undefined) {
  const [target, setTarget] = useState<{ img: GenImage | null; v: DocVersion | null; node: boolean } | null>(null)
  const onContextMenu = (e: MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-id], [data-vid]')
    if (!el) return e.preventDefault()
    const img = el.dataset.id ? (list?.find((x) => x.id === el.dataset.id) ?? null) : null
    const vid = img ? img.versionId : el.dataset.vid
    const v = versions?.find((x) => x.id === vid) ?? null
    if (!img && !v) return e.preventDefault()
    setTarget({ img: img ?? (v ? (list?.find((x) => x.versionId === v.id) ?? null) : null), v, node: !img })
  }
  return { target, setTarget, onContextMenu }
}

export function usePendingHistory(docId: string, matched: DocVersion | null | undefined) {
  const group = useGen(useShallow(({ running }) => {
    if (running?.docId !== docId) return null
    const { versionId, importId, done, job } = running
    const nextCount = versionId === null && !importId && job.type !== 'inpaint' ? done.reduce((n, finished) => n + Number(!finished), 0) : 0
    return { versionId, importId, nextCount, type: job.type }
  }))
  const nextCount = group?.nextCount ?? 0
  const runNew = nextCount > 0
  return { group, nextCount, runNew, showNext: matched === null || runNew, label: group ? pendingLabel(group, matched) : null }
}

/** The segment label the run in progress opens with, or null when it joins the last segment: a generation opens with its version (a new
 * one = 'next'), an inpaint roll with the version its prompt matches, tool results never. */
export function pendingLabel(r: { versionId: string | null; type: Running['job']['type'] }, matched: DocVersion | null | undefined): string | null {
  if (r.type === 'action') return null
  if (r.type === 'inpaint') return matched?.id ?? null
  return r.versionId ?? 'next'
}

export const byTime = (a: GenImage, b: GenImage) => a.createdAt - b.createdAt || a.batch.localeCompare(b.batch) || a.index - b.index

/** The strip's order: oldest on the left, every run added on the right. */
export const historyOrder = (list: GenImage[]) => [...list].sort(byTime)

/** One run: a generation, one inpaint roll or one tool action. */
export interface StripGroup {
  key: string
  images: GenImage[]
}

/** Time-ordered runs, one per batch. */
export function timeline(list: GenImage[]): StripGroup[] {
  const groups: StripGroup[] = []
  for (const img of historyOrder(list)) {
    let g = groups.at(-1)
    if (!g || g.key !== img.batch) groups.push((g = { key: img.batch, images: [] }))
    g.images.push(img)
  }
  return groups
}

/** Runs made with one prompt version in a row. */
export interface Segment {
  /** The first run's batch: stays when a later segment of the same version merges in. 'pending' for one the run in progress opens. */
  key: string
  /** Version id, importKey() for an imported picture, 'next' for a new version being made, '' when unlabelled. */
  label: string
  v: DocVersion | null
  imported?: GenImage
  runs: StripGroup[]
  images: GenImage[]
}

/** The label a run opens a segment with, or null when it joins the one before: generations by their version, inpaint rolls by the version
 * their prompt matches, imported pictures by themselves; tool results and rolls whose prompt matches no version never open one. */
function opensWith(g: StripGroup, versions: DocVersion[] | undefined): string | null {
  const x = g.images[0]
  if (x.label === 'import') return importKey(x.id)
  if (x.label === 'inpaint') return imageVersion(x, versions)?.id ?? null
  if (!x.label) return x.versionId ?? null
  return null
}

export function segments(list: GenImage[], versions: DocVersion[] | undefined): Segment[] {
  const byId = new Map((versions ?? []).map((v) => [v.id, v]))
  const out: Segment[] = []
  for (const g of timeline(list)) {
    const label = opensWith(g, versions)
    const last = out.at(-1)
    if (last && (label === null || label === last.label)) {
      last.runs.push(g)
      last.images.push(...g.images)
      continue
    }
    const l = label ?? ''
    out.push({ key: g.key, label: l, v: byId.get(l) ?? null, imported: l.startsWith('import:') ? g.images[0] : undefined, runs: [g], images: [...g.images] })
  }
  return out
}

/** Whether the run in progress opens a segment of its own. */
export const pendingOpens = (segs: Segment[], label: string | null | undefined) => label != null && label !== segs.at(-1)?.label

/** The latest two segments are open (one the run in progress opens counts), older ones closed; a manual open or close wins. */
export function foldOpen(segs: Segment[], pendingNew: boolean, manual: Record<string, boolean> | undefined): boolean[] {
  const n = segs.length + Number(pendingNew)
  return segs.map((s, i) => manual?.[s.key] ?? i >= n - 2)
}

/** A closed segment shows one image: the selected one, else the selected one's source, else the latest favourite, else the last. */
export function coverOf(seg: Segment, sel: GenImage | null, fav: Record<string, unknown>): GenImage {
  const has = (id: string | undefined) => (id ? seg.images.find((x) => x.id === id) : undefined)
  const pick = has(sel?.id) ?? (sel && sel.label !== 'import' ? has(sel.sourceId) : undefined)
  if (pick) return pick
  let f: GenImage | undefined
  for (const x of seg.images) if (x.id in fav && (!f || x.createdAt >= f.createdAt)) f = x
  return f ?? seg.images[seg.images.length - 1]
}

/** Thumbnails the strip shows, in order: every image of an open segment, the cover of a closed one. */
export const visibleImages = (segs: Segment[], open: boolean[], sel: GenImage | null, fav: Record<string, unknown>) =>
  segs.flatMap((s, i) => (open[i] ? s.images : [coverOf(s, sel, fav)]))

/** Rolls of the same source with the same mask, back to back, read as one run: no rule between them. */
export function sameRoll(a: StripGroup, b: StripGroup, maskKeys: Record<string, string>) {
  const x = a.images[0]
  const y = b.images[0]
  return x.label === 'inpaint' && y.label === 'inpaint' && x.sourceId === y.sourceId && maskKeys[x.id] === maskKeys[y.id]
}

/** What to highlight with the selected image: where it came from (its source) and the rest of its run (the other rolls of that source,
 * or what was made from it). */
export function relatives(list: GenImage[], sel: GenImage | null): { source: string | null; related: Set<string> } {
  const related = new Set<string>()
  if (!sel) return { source: null, related }
  const source = sel.sourceId && sel.label !== 'import' && list.some((x) => x.id === sel.sourceId) ? sel.sourceId : null
  if (source) related.add(source)
  for (const x of list) {
    if (x.id === sel.id) continue
    if (sel.label === 'inpaint' && x.label === 'inpaint' && x.sourceId === sel.sourceId) related.add(x.id)
    if (x.sourceId === sel.id && x.label !== 'import') related.add(x.id)
  }
  return { source, related }
}

export function selectVersion(docId: string, v: DocVersion) {
  const trash = useMarks.getState().trash
  const first = useGen.getState().history[docId]?.find((x) => x.versionId === v.id && !(x.id in trash))
  useGen.getState().select(docId, first?.id ?? v.id)
}

/** The strip as it stands now, outside React: segments, which are open, and the selected image. */
function stripNow(docId: string) {
  const gen = useGen.getState()
  const { trash, fav } = useMarks.getState()
  const list = (gen.history[docId] ?? []).filter((x) => !(x.id in trash))
  const versions = useVersions.getState().byDoc[docId]
  const segs = segments(list, versions)
  const r = gen.running?.docId === docId ? gen.running : null
  const matched = r && versions ? (findVersion(versions, getDocStore(r.tabId).getState().doc) ?? null) : null
  const label = r ? pendingLabel({ versionId: r.versionId, type: r.job.type }, matched) : null
  const open = foldOpen(segs, pendingOpens(segs, label), useHistoryFold.getState().byDoc[docId])
  const selId = gen.selected[docId]
  const sel = list.find((x) => x.id === selId) ?? null
  return { segs, open, sel, fav }
}

export function stepHistory(docId: string, delta: 1 | -1) {
  stripFollow.held = false
  const { segs, open, sel, fav } = stripNow(docId)
  const shown = visibleImages(segs, open, sel, fav)
  if (!shown.length) return
  const at = sel ? shown.findIndex((x) => x.id === sel.id) : -1
  const next = shown[Math.min(shown.length - 1, Math.max(0, (at < 0 ? shown.length - 1 : at) + delta))]
  if (next.id !== sel?.id) useGen.getState().select(docId, next.id)
}

/** Open the closed segment the selected image is in. */
export function openSelected(docId: string): boolean {
  const { segs, open, sel } = stripNow(docId)
  const i = sel ? segs.findIndex((s) => s.images.includes(sel)) : -1
  if (i < 0 || open[i]) return false
  setFold(docId, segs[i].key, true)
  return true
}

export function historyKey(docId: string, e: KeyboardEvent): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
  if (e.key === 'Enter') {
    if (e.repeat || !openSelected(docId)) return false
    e.preventDefault()
    return true
  }
  const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!delta) return false
  e.preventDefault()
  stepHistory(docId, delta)
  return true
}
