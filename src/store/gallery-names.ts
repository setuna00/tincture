import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { versionKey } from '@/lib/versions'
import { IMPORTED } from '@/lib/gallery-ids'
import type { GenImage } from './storage'
import { useMarks } from './gallery-marks'
import type { DocMeta } from '@/types'
import { useLibrary, type RecentDoc, type SavedDoc } from './library'
import { getDocStore, useTabs } from './tabs'

const snapTitle = (img: Pick<GenImage, 'doc'>) => img.doc.meta.title.trim() || tr('gallery.galleryNames.untitled')

export function nameKey(img: GenImage): string | null {
  if (img.tabId === IMPORTED) return `imp:${versionKey(img.doc)}`
  return img.versionId ? `v:${img.versionId}` : null
}

function collectDocTitles(recent: RecentDoc[], docs: SavedDoc[], open: DocMeta[], untitled: string): Map<string, string> {
  const out = new Map<string, string>()
  const at = new Map<string, number>()
  const put = (docId: string | undefined, title: string, t: number) => {
    if (!docId || (at.get(docId) ?? -1) > t) return
    at.set(docId, t)
    out.set(docId, title.trim() || untitled)
  }
  for (const r of recent) if (r.doc) put(r.doc.meta.docId, r.doc.meta.title, r.closedAt)
  for (const d of docs) put(d.doc.meta.docId, d.doc.meta.title, d.savedAt)
  for (const meta of open) put(meta.docId, meta.title, Number.POSITIVE_INFINITY)
  return out
}

const openIds = (order: string[], starts: string[]) => order.filter((id) => !starts.includes(id))
const readMeta = (ids: string[]) => ids.map((id) => getDocStore(id).getState().doc.meta)

export function currentDocTitles(): Map<string, string> {
  const { order, starts } = useTabs.getState()
  const { recent, docs } = useLibrary.getState()
  return collectDocTitles(recent, docs, readMeta(openIds(order, starts)), tr('gallery.galleryNames.untitled'))
}

function useOpenMetas(): DocMeta[] {
  const order = useTabs((s) => s.order)
  const starts = useTabs((s) => s.starts)
  const ids = useMemo(() => openIds(order, starts), [order, starts])
  const subscribe = useCallback((onChange: () => void) => {
    const offs = ids.map((id) => getDocStore(id).subscribe((s, p) => s.doc.meta !== p.doc.meta && onChange()))
    return () => offs.forEach((off) => off())
  }, [ids])
  const readOpen = useShallow(readMeta)
  return useSyncExternalStore(subscribe, () => readOpen(ids))
}

/** Documents that still exist: open tabs and 我的文档. One closed without saving is gone; its images stay in the gallery. */
export function liveDocIds(docs: readonly SavedDoc[], open: readonly DocMeta[]): Set<string> {
  const out = new Set<string>()
  for (const d of docs) out.add(d.doc.meta.docId ?? d.id)
  for (const m of open) if (m.docId) out.add(m.docId)
  return out
}

export function useLiveDocIds(): Set<string> {
  const docs = useLibrary((s) => s.docs)
  const open = useOpenMetas()
  return useMemo(() => liveDocIds(docs, open), [docs, open])
}

export function useDocTitles(): Map<string, string> {
  const { t } = useTranslation()
  const docs = useLibrary((s) => s.docs)
  const recent = useLibrary((s) => s.recent)
  const open = useOpenMetas()
  const untitled = t('gallery.galleryNames.untitled')
  return useMemo(() => collectDocTitles(recent, docs, open, untitled), [recent, docs, open, untitled])
}

export interface Namer {
  doc(img: GenImage): string
  stack(items: readonly GenImage[], cover: GenImage): string
  image(img: GenImage): string
  custom(img: GenImage): boolean
}

export function makeNamer(titles: Map<string, string>, stackNames: Record<string, string>, imageNames: Record<string, string>): Namer {
  const doc = (img: GenImage) => (img.tabId === IMPORTED ? snapTitle(img) : (titles.get(img.tabId) ?? snapTitle(img)))
  const own = (img: GenImage) => {
    const k = nameKey(img)
    return k ? stackNames[k] : undefined
  }
  return {
    doc,
    stack(items, cover) {
      for (const img of [cover, ...[...items].reverse()]) {
        const n = own(img)
        if (n) return n
      }
      return doc(cover)
    },
    image: (img) => imageNames[img.id] ?? own(img) ?? doc(img),
    custom: (img) => !!(imageNames[img.id] ?? own(img)),
  }
}

export function useNamer(): Namer {
  const titles = useDocTitles()
  const stackNames = useMarks((s) => s.stackNames)
  const imageNames = useMarks((s) => s.imageNames)
  return useMemo(() => makeNamer(titles, stackNames, imageNames), [titles, stackNames, imageNames])
}

export function nameNow(img: GenImage): string {
  const m = useMarks.getState()
  return makeNamer(currentDocTitles(), m.stackNames, m.imageNames).image(img)
}

export function renameStack(items: readonly GenImage[], cover: GenImage, name: string) {
  const keys = [...new Set(items.map(nameKey).filter((k): k is string => !!k))]
  if (!keys.length) return
  const m = useMarks.getState()
  const v = name.trim()
  const fallback = makeNamer(currentDocTitles(), {}, {}).doc(cover)
  const next = { ...m.stackNames }
  for (const k of keys) {
    if (!v || v === fallback) delete next[k]
    else next[k] = v
  }
  useMarks.setState({ stackNames: next })
}

export function renameImage(img: GenImage, name: string) {
  const m = useMarks.getState()
  const v = name.trim()
  const inherited = makeNamer(currentDocTitles(), m.stackNames, {}).image(img)
  const next = { ...m.imageNames }
  if (!v || v === inherited) delete next[img.id]
  else next[img.id] = v
  useMarks.setState({ imageNames: next })
}
