import { t as tr } from '@/i18n'
import { useMemo } from 'react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { newId } from '@/lib/nai'
import { groupBatches, versionKey } from '@/lib/versions'
import type { Doc } from '@/types'
import { undoIfUnchanged, type DocStore } from './doc'
import { BROWSER_ONLY, imageStore, versionStore, type DocVersion, type GenImage } from './storage'

export type { DocVersion }

interface VersionsState {
  byDoc: Record<string, DocVersion[] | undefined>
}

export const useVersions = create<VersionsState>()(() => ({ byDoc: {} }))

const loads = new Map<string, Promise<DocVersion[]>>()

export function loadVersions(docId: string): Promise<DocVersion[]> {
  return readVersions(docId).catch(() => [])
}

function readVersions(docId: string): Promise<DocVersion[]> {
  const have = useVersions.getState().byDoc[docId]
  if (have) return Promise.resolve(have)
  let p = loads.get(docId)
  if (!p) {
    p = versionStore
      .list(docId)
      .then((list) => {
        const cur = useVersions.getState().byDoc[docId]
        if (cur) return cur
        useVersions.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: list } }))
        return list
      })
      .finally(() => loads.delete(docId))
    loads.set(docId, p)
  }
  return p
}

export function latestVersion(docId: string): number | undefined {
  const list = useVersions.getState().byDoc[docId]
  return list?.length ? list[list.length - 1].n : undefined
}

// Lists are replaced on append. Build each index only when its lookup is needed.
function versionIndex(key: (v: DocVersion) => string) {
  const cache = new WeakMap<readonly DocVersion[], Map<string, DocVersion>>()
  return (list: readonly DocVersion[], value: string) => {
    let index = cache.get(list)
    if (!index) {
      index = new Map()
      for (const v of list) {
        const k = key(v)
        if (!index.has(k)) index.set(k, v)
      }
      cache.set(list, index)
    }
    return index.get(value)
  }
}

const byId = versionIndex((v) => v.id)
const byPrompt = versionIndex((v) => versionKey(v.snapshot))
export const findVersion = (list: readonly DocVersion[], doc: Doc) => byPrompt(list, versionKey(doc))

export function recordVersion(docId: string, doc: Doc, info: { kind: 'gen' } | { kind: 'ai'; aiRequest?: string; aiCount: number }): DocVersion | null {
  const list = useVersions.getState().byDoc[docId]
  if (!list) return null
  const same = findVersion(list, doc)
  if (same) return info.kind === 'gen' ? same : null
  const v: DocVersion = {
    id: newId('ver'),
    docId,
    n: Math.max(0, ...list.map((x) => x.n)) + 1,
    kind: info.kind,
    createdAt: Date.now(),
    snapshot: structuredClone(doc),
    ...(info.kind === 'ai' ? { aiCount: info.aiCount, ...(info.aiRequest ? { aiRequest: info.aiRequest } : {}) } : {}),
  }
  useVersions.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: [...list, v] } }))
  void versionStore.put(v)
  return v
}

export async function recordAiVersion(docId: string, doc: Doc, aiCount: number, aiRequest?: string) {
  try {
    await readVersions(docId).catch(() => readVersions(docId))
  } catch {
    toast.error(tr('storage.writeRejected.version'))
    return
  }
  recordVersion(docId, doc, { kind: 'ai', aiCount, aiRequest })
}

export const isCurrentVersion = (doc: Doc, v: DocVersion) => versionKey(doc) === versionKey(v.snapshot)

export function useMatchedVersion(docId: string, doc: Doc): DocVersion | null | undefined {
  const list = useVersions((s) => s.byDoc[docId])
  return useMemo(() => (list ? (findVersion(list, doc) ?? null) : undefined), [list, doc])
}

export const nextVersionN = (list: readonly DocVersion[] | undefined) => Math.max(0, ...(list ?? []).map((v) => v.n)) + 1

export function revertToVersion(store: DocStore, v: DocVersion) {
  const before = store.getState().doc
  if (isCurrentVersion(before, v)) return
  const snap = structuredClone(v.snapshot)
  store.getState().replaceDoc({ ...snap, meta: before.meta })
  const after = store.getState().doc
  const undo = () => undoIfUnchanged(store, after, () => store.getState().replaceDoc(before))
  toast(tr('gen.history.importedPrompt', { v0: v.n }), { id: `revert-${v.docId}`, action: { label: tr('common.undo'), onClick: undo } })
}

/** The version an image shows as its own: an inpaint roll by the prompt it was sent with (null when that prompt is no version), anything
 * else by its stored versionId. The info bar, thumbnails and the strip's segments all read it from here; the stored versionId stays. */
export function imageVersion(img: Pick<GenImage, 'label' | 'doc' | 'versionId'>, list: readonly DocVersion[] | undefined): DocVersion | null {
  if (!list) return null
  if (img.label === 'inpaint') return findVersion(list, img.doc) ?? null
  return (img.versionId && byId(list, img.versionId)) || null
}

export function useImageVersion(docId: string, img: GenImage | null): DocVersion | null {
  const list = useVersions((s) => s.byDoc[docId])
  return useMemo(() => (img ? imageVersion(img, list) : null), [img, list])
}

/** What "Import prompt" brings back for an image: an inpaint result keeps its own prompt (it made no version), otherwise the version. */
export type PromptSource = { v: DocVersion } | { img: GenImage }
export function promptSource(img: GenImage | null, v: DocVersion | null): PromptSource | null {
  if (img?.label === 'inpaint' && (!v || versionKey(img.doc) !== versionKey(v.snapshot))) return { img }
  return v ? { v } : null
}
export const isCurrentPrompt = (doc: Doc, p: PromptSource) => versionKey(doc) === versionKey('v' in p ? p.v.snapshot : p.img.doc)

export function importPrompt(store: DocStore, p: PromptSource) {
  if ('v' in p) return revertToVersion(store, p.v)
  const before = store.getState().doc
  if (isCurrentPrompt(before, p)) return
  store.getState().replaceDoc({ ...structuredClone(p.img.doc), meta: before.meta })
  const after = store.getState().doc
  const undo = () => undoIfUnchanged(store, after, () => store.getState().replaceDoc(before))
  toast(tr('gen.history.importedImagePrompt'), { id: `revert-${p.img.tabId}`, action: { label: tr('common.undo'), onClick: undo } })
}

export async function adoptLegacyImages(docId: string, images: GenImage[]): Promise<GenImage[]> {
  if (!BROWSER_ONLY) return images
  const orphans = images.filter((x) => !x.versionId && !x.label)
  if (!orphans.length) return images
  const list = await readVersions(docId)
  const { versions, of } = groupBatches(orphans, list)
  const made = versions.map((v): DocVersion => ({ id: newId('ver'), docId, n: v.n, kind: 'gen', createdAt: v.createdAt, snapshot: v.snapshot }))
  const all = [...list, ...made]
  useVersions.setState((s) => ({ byDoc: { ...s.byDoc, [docId]: all } }))
  for (const v of made) await versionStore.put(v)
  return Promise.all(
    images.map(async (img) => {
      const n = of.get(img.id)
      const v = n === undefined ? undefined : all.find((x) => x.n === n)
      if (!v) return img
      const next = { ...img, versionId: v.id, version: v.n }
      await imageStore.put(next, await imageStore.blob(img.id)).catch(() => {})
      return next
    }),
  )
}
