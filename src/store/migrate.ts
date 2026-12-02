// Keep browser data as a backup; stage and validate all records before one backend transaction so interrupted migrations can restart safely.
import { get, keys } from 'idb-keyval'
import { apiFetch, framed, isLibraryAsset, isLibraryKey, VERSION_PREFIX, type DocVersion, type GenImage } from './storage'

const DONE = 'pe:migrated'
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

export interface Migrated {
  kv: number
  kvBytes: number
  images: number
  imageBytes: number
  assets: number
  assetBytes: number
  versions?: number
}

/** Mirrors the backend's version check so one bad record is skipped rather than rejected at commit. */
const validVersion = (v: DocVersion | undefined): v is DocVersion =>
  !!v && typeof v.id === 'string' && ID_RE.test(v.id) && typeof v.docId === 'string' && !!v.docId && Number.isInteger(v.n) && v.n > 0 && (v.kind === 'gen' || v.kind === 'ai') && !!v.snapshot && typeof v.snapshot === 'object'

type OldImage = Omit<GenImage, 'mime' | 'size'> & { blob: Blob }

/** Replace lone surrogates before counting bytes because SQLite UTF-8 conversion replaces them with U+FFFD. */
const wellFormed = (s: string) => ((s as { toWellFormed?: () => string }).toWellFormed?.() ?? s)
const utf8 = new TextEncoder()

export async function migrateFromBrowser(libraryId: string, onStart?: () => (done: number, total: number) => void): Promise<Migrated | null> {
  const kv: Record<string, string> = {}
  if (localStorage.getItem(DONE)) return null
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k === null) throw new Error('无法读取浏览器存档清单')
    if (isLibraryKey(k)) {
      const v = localStorage.getItem(k)
      if (v === null) throw new Error(`无法读取浏览器存档：${k}`)
      kv[k] = wellFormed(v)
    }
  }
  const idbKeys = (await keys()).filter((k): k is string => typeof k === 'string')
  const genKeys = idbKeys.filter((k) => k.startsWith('gen:'))
  const assetKeys = idbKeys.filter(isLibraryAsset)
  const versionKeys = idbKeys.filter((k) => k.startsWith(VERSION_PREFIX))
  const total = genKeys.length + assetKeys.length + versionKeys.length
  if (!Object.keys(kv).length && !total) return null

  const progress = onStart?.()
  let done = 0
  const { token } = (await (await apiFetch('/migrate/begin', { method: 'POST' })).json()) as { token: string }
  const expect = { images: genKeys.length, imageBytes: 0, assets: assetKeys.length, assetBytes: 0, versions: versionKeys.length }

  for (const k of genKeys) {
    const r = await get<OldImage>(k)
    // A malformed record would fail every startup; skip it (the browser copy stays) instead of blocking the app.
    if (r?.blob instanceof Blob && typeof r.id === 'string' && ID_RE.test(r.id) && r.doc && typeof r.doc === 'object') {
      const { blob, ...rest } = r
      const img: GenImage = { ...rest, tabId: rest.tabId ?? k.slice(4).split(':')[0], mime: blob.type || 'image/webp', size: blob.size }
      await apiFetch(`/migrate/${token}/image`, { method: 'POST', headers: { 'content-type': 'application/x-pe-image' }, body: framed(img, blob) })
      expect.imageBytes += blob.size
    } else {
      expect.images--
      console.warn('Skipping malformed browser image record:', k)
    }
    progress?.(++done, total)
  }
  for (const k of assetKeys) {
    const b = await get<Blob>(k)
    if (b instanceof Blob) {
      await apiFetch(`/migrate/${token}/asset?key=${encodeURIComponent(k)}`, { method: 'POST', headers: { 'content-type': b.type || 'image/webp' }, body: b })
      expect.assetBytes += b.size
    } else {
      expect.assets--
      console.warn('Skipping browser asset without a Blob:', k)
    }
    progress?.(++done, total)
  }
  for (const k of versionKeys) {
    const v = await get<DocVersion>(k)
    if (!validVersion(v) || k !== `${VERSION_PREFIX}${v.docId}:${v.id}`) {
      expect.versions--
      console.warn('Skipping malformed browser version record:', k)
      progress?.(++done, total)
      continue
    }
    await apiFetch(`/migrate/${token}/version`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(v) })
    progress?.(++done, total)
  }

  const res = (await (
    await apiFetch(`/migrate/${token}/commit`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kv, expect }) })
  ).json()) as Migrated
  const want: Migrated = { kv: Object.keys(kv).length, kvBytes: Object.values(kv).reduce((n, v) => n + utf8.encode(v).length, 0), ...expect }
  const off = (Object.keys(want) as (keyof Migrated)[]).filter((k) => res[k] !== want[k])
  if (off.length) throw new Error(`核对不上：${off.map((k) => `${k} ${res[k]} ≠ ${want[k]}`).join('，')}`)
  try {
    localStorage.setItem(DONE, JSON.stringify({ at: Date.now(), libraryId, ...res }))
  } catch {
  }
  return res
}
