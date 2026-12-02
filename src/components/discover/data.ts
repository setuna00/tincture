import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import treeUrl from '@/assets/tags/tree.json.gz?url'
import aText from '../../../data/tags/tree/a.txt?raw'
import bText from '../../../data/tags/tree/b.txt?raw'
import cText from '../../../data/tags/tree/c.txt?raw'
import { fetchJsonGz } from '@/lib/tag-data'
import { lazyLoad } from '@/lib/lazy-load'
import { aliasOf, initTagDb, lookupTag, TAGS } from '@/lib/tagdb'
import { buildCatalog, parseList, UNASSIGNED, UNASSIGNED_PATH, type Catalog, type ListNode, type TreeFile } from '@/lib/discover'
import { collectUsage, type UsageSource } from '@/lib/usage'
import { allSections } from '@/store/doc'
import { useLibrary, variantBase } from '@/store/library'
import { toListTree, type UserList } from '@/lib/lists'
import type { BuiltinListId } from '@/store/prefs'
import { getDocStore, useTabs } from '@/store/tabs'
import type { Doc, TagEntry } from '@/types'

export const LISTS: { id: BuiltinListId; name: string; hint: string }[] = [
  { id: 'a', name: '按维度', get hint() { return tr('discover.data.categoryHint') } },
  { id: 'b', name: '按区块', get hint() { return tr('discover.data.blockHint') } },
  { id: 'c', name: '按身体部位', get hint() { return tr('discover.data.bodyHint') } },
]
const TEXT: Record<BuiltinListId, string> = { a: aText, b: bText, c: cText }

const trees = new Map<BuiltinListId, ListNode>()
export function listTree(id: BuiltinListId): ListNode {
  let t = trees.get(id)
  if (!t) {
    t = parseList(TEXT[id])
    t.children.push({ title: UNASSIGNED, path: UNASSIGNED_PATH, depth: 1, children: [], tags: [] })
    trees.set(id, t)
  }
  return t
}

export const customTree = (l: UserList): ListNode => toListTree(l)

function canonicalTag(name: string, c: Catalog | null): string {
  return c?.renamedTo.get(name) ?? name
}

export function listTagOf(text: string, c: Catalog): string {
  const raw = text.trim()
  const k = raw.toLowerCase()
  const t = lookupTag(k)
  if (t) return canonicalTag(t.name, c)
  const a = aliasOf(k)
  return a ? canonicalTag(a, c) : raw
}

export function normalizeListTags(texts: string[], c: Catalog): { tags: string[]; merged: [string, string][] } {
  const tags: string[] = []
  const merged: [string, string][] = []
  const seen = new Set<string>()
  for (const x of texts) {
    const from = x.trim()
    const to = listTagOf(from, c)
    if (to.toLowerCase() !== from.toLowerCase() && !merged.some(([f]) => f === from)) merged.push([from, to])
    const k = to.toLowerCase()
    if (!from || seen.has(k)) continue
    seen.add(k)
    tags.push(to)
  }
  return { tags, merged }
}

export function mergedNote(merged: [string, string][]): string | null {
  if (!merged.length) return null
  if (merged.length === 1) {
    const [from, to] = merged[0]
    return tr('discover.data.normalized', { v0: from, v1: to, v2: lookupTag(from.toLowerCase()) ? tr('discover.data.oldName') : tr('discover.data.alias'), v3: to })
  }
  const head = merged
    .slice(0, 3)
    .map(([f, t]) => `${f} → ${t}`)
    .join('、')
  return tr('discover.data.normalizedCount', { count: merged.length, v0: merged.length, v1: head, v2: merged.length > 3 ? '…' : '' })
}

export interface RowTag extends TagEntry {
  kind?: 'unknown'
}
export function rowTagOf(text: string): RowTag {
  return lookupTag(text) ?? { name: text, zh: '', category: 'general', count: -1, kind: 'unknown' }
}
export function officialOf(text: string, c: Catalog | null): string {
  const k = text.toLowerCase()
  if (lookupTag(k)) return canonicalTag(k, c)
  return aliasOf(k) ?? k
}
export function customPlaces(tree: ListNode, name: string, c: Catalog | null): { paths: string[]; rows: string[] } {
  const paths: string[] = []
  const rows: string[] = []
  const walk = (n: ListNode) => {
    for (const t of n.tags)
      if (officialOf(t, c) === name || t.toLowerCase() === name) {
        paths.push(n.path)
        rows.push(t)
        break
      }
    n.children.forEach(walk)
  }
  tree.children.forEach(walk)
  return { paths, rows }
}

const loadTree = lazyLoad(() => fetchJsonGz<TreeFile>(new URL(treeUrl, location.href).href))
let catalog: Catalog | undefined
export async function loadCatalog(): Promise<Catalog> {
  if (catalog) return catalog
  const [, tree] = await Promise.all([initTagDb(), loadTree()])
  if (!TAGS.length) return buildCatalog(TAGS, tree)
  return catalog ??= buildCatalog(TAGS, tree)
}

export function useCatalogState() {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    loadCatalog()
      .then((result) => alive && setCatalog(result))
      .catch((error) => {
        console.error('分类数据加载失败', error)
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [])
  return { catalog, failed }
}

export function useCatalog(): Catalog | null {
  return useCatalogState().catalog
}

export { loadWikiZh, useWikiZh } from '@/lib/wiki-zh-pack'

const docChips = (d: Doc) => [...allSections(d)].flatMap((s) => s.chips)

export function useUsage(c: Catalog | null): Map<string, string[]> {
  const { t: tr } = useTranslation()
  const [st, ct, dt, recent, variants] = useLibrary(useShallow((s) => [s.sectionTemplates, s.characterTemplates, s.docs, s.recent, s.variants] as const))
  const tabs = useTabs((s) => s.order.filter((id) => !s.starts.includes(id)).join('|'))
  return useMemo(() => {
    const sources: UsageSource[] = []
    for (const id of tabs ? tabs.split('|') : []) {
      const d = getDocStore(id).getState().doc
      sources.push({ place: tr('discover.data.document', { v0: d.meta.title || tr('discover.data.untitled') }), chips: docChips(d) })
    }
    for (const r of recent) if (r.doc) sources.push({ place: tr('discover.data.recent', { v0: r.title || tr('discover.data.untitled') }), chips: docChips(r.doc) })
    for (const t of st) sources.push({ place: tr('discover.data.blockTemplate', { v0: t.name }), chips: t.chips })
    for (const t of ct) sources.push({ place: tr('discover.data.characterTemplate', { v0: t.name }), chips: [...t.prompt, ...t.uc].flatMap((s) => s.chips) })
    for (const t of dt) sources.push({ place: tr('discover.data.myDocument', { v0: t.title }), chips: docChips(t.doc) })
    const official = (text: string) => {
      const k = text.toLowerCase()
      if (lookupTag(k)) return canonicalTag(k, c)
      return variantBase(k, variants, (x) => !!lookupTag(x)) ?? aliasOf(k) ?? k
    }
    return collectUsage(sources, official)
  }, [st, ct, dt, recent, variants, tabs, c, tr])
}
