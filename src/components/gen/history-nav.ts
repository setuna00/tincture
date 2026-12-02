import { t as tr } from '@/i18n'
import { useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMarks } from '@/store/gallery-marks'
import { stripFollow, useGen, type GenImage } from '@/store/gen'
import { useVersions, type DocVersion } from '@/store/versions'

export const importLabel = () => tr('editor.imageIntake.importPrompt')

export const byOldest = (a: GenImage, b: GenImage) => a.createdAt - b.createdAt || a.index - b.index

export interface HistoryGroup {
  key: string
  v: DocVersion | null
  imported?: GenImage
  images: GenImage[]
  at: number
}

export const importKey = (id: string) => `import:${id}`

export function groupByVersion(list: GenImage[], versions: DocVersion[] | undefined): HistoryGroup[] {
  const byId = new Map((versions ?? []).map((v) => [v.id, v]))
  const imgs = new Map(list.map((x) => [x.id, x]))
  const keyOf = (img: GenImage): string => {
    if (img.versionId) return img.versionId
    let cur: GenImage | undefined = img
    for (let i = 0; cur && i < 64; i++) {
      if (cur.label === 'import') return importKey(cur.id)
      cur = cur.sourceId ? imgs.get(cur.sourceId) : undefined
    }
    return ''
  }
  const groups = new Map<string, HistoryGroup>()
  for (const img of [...list].sort(byOldest)) {
    const key = keyOf(img)
    let g = groups.get(key)
    if (!g) {
      const v = byId.get(key) ?? null
      const imported = key.startsWith('import:') ? imgs.get(key.slice('import:'.length)) : undefined
      groups.set(key, (g = { key, v, imported, images: [], at: v ? v.createdAt : imported ? imported.createdAt : -Infinity }))
    }
    g.images.push(img)
  }
  return [...groups.values()].sort(compareGroups)
}

const compareGroups = (a: HistoryGroup, b: HistoryGroup) => a.at - b.at || (a.v?.n ?? -1) - (b.v?.n ?? -1)

export function useHistoryGroups(list: GenImage[] | undefined, versions: DocVersion[] | undefined, matched: DocVersion | null | undefined, runningVersionId: string | null | undefined, order: 'oldest' | 'newest') {
  return useMemo(() => {
    const have = groupByVersion(list ?? [], versions)
    const keys = new Set(have.map((g) => g.key))
    const extra = [matched, versions?.find((v) => v.id === runningVersionId)].filter((v): v is DocVersion => !!v && !keys.has(v.id))
    const all: HistoryGroup[] = [...have, ...[...new Set(extra)].map((v) => ({ key: v.id, v, images: [] as GenImage[], at: v.createdAt }))]
    return all.sort(order === 'oldest' ? compareGroups : (a, b) => compareGroups(b, a))
  }, [list, versions, matched, runningVersionId, order])
}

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
    const { versionId, importId, done } = running
    const nextCount = versionId === null && !importId ? done.reduce((n, finished) => n + Number(!finished), 0) : 0
    return { versionId, importId, nextCount }
  }))
  const nextCount = group?.nextCount ?? 0
  const runNew = nextCount > 0
  return { group, nextCount, runNew, showNext: matched === null || runNew }
}

export const historyOrder = (list: GenImage[], versions: DocVersion[] | undefined) => groupByVersion(list, versions).flatMap((g) => g.images)

export function selectVersion(docId: string, v: DocVersion) {
  const trash = useMarks.getState().trash
  const first = useGen.getState().history[docId]?.find((x) => x.versionId === v.id && !(x.id in trash))
  useGen.getState().select(docId, first?.id ?? v.id)
}

export function stepHistory(docId: string, delta: 1 | -1) {
  stripFollow.held = false
  const gen = useGen.getState()
  const trash = useMarks.getState().trash
  const list = (gen.history[docId] ?? []).filter((x) => !(x.id in trash))
  const ordered = historyOrder(list, useVersions.getState().byDoc[docId])
  if (!ordered.length) return
  const sel = gen.selected[docId]
  const at = ordered.findIndex((x) => x.id === sel)
  const next = ordered[Math.min(ordered.length - 1, Math.max(0, (at < 0 ? ordered.length - 1 : at) + delta))]
  if (next.id !== sel) gen.select(docId, next.id)
}

export function historyKey(docId: string, e: KeyboardEvent): boolean {
  const delta = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
  if (!delta || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
  e.preventDefault()
  stepHistory(docId, delta)
  return true
}
