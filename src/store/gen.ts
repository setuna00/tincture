// Preserve NAI's lossless WebP bytes because they carry generation metadata.
import { t as tr } from '@/i18n'
import { useMemo } from 'react'
import { create } from 'zustand'
import { useStore } from 'zustand'
import { toast } from 'sonner'
import { composite, maskPng, sourcePng } from '@/lib/inpaint-image'
import { buildInpaintRequest, inpaintModelId, inpaintPrice, inpaintRefs, inpaintSettings, inpaintSize, type Mask } from '@/lib/nai-inpaint'
import { readImageMeta } from '@/lib/nai-image'
import {
  buildGenerateRequest,
  generateStream,
  generationPrice,
  genPrice,
  maxSamplesForSize,
  naiModelId,
  NaiError,
  PRICE_TOO_LONG,
  randomSeed,
  streamProgress,
  type GenerateBody,
  type NaiErrorKind,
} from '@/lib/nai-api'
import { effectiveSettings } from '@/lib/nai-write'
import { activeRefs, VIBE_ENCODE_PRICE, vibeEncoded } from '@/lib/nai-refs'
import type { ImageAction } from '@/lib/nai-tools'
import { newId } from '@/lib/nai'
import { encodeVibe, RefError, withRefs } from '@/lib/ref-request'
import type { DocSettings, VibeRef } from '@/types'
import { docIdOf } from './doc'
import { moveImagesToTrash, useMarks } from './gallery-marks'
import { pricingAccount, useNai } from './nai'
import { useParamsPanel } from './right-panel'
import { checkVibeCodes, putVibeCode, refBlob, useVibeCodes, vibeCode, vibeCodeKey } from './ref-images'
import { changeLibraryDir, imageStore, type GenImage } from './storage'
import { flushDocWrites, getDocStore } from './tabs'
import { adoptLegacyImages, findVersion, imageVersion, loadVersions, recordVersion, useVersions, type DocVersion } from './versions'

export type { GenImage }

export interface ActionJob {
  type: 'action'
  action: ImageAction
  source: GenImage
  indeterminate: boolean
}

export interface Running {
  tabId: string
  docId: string
  n: number
  width: number
  height: number
  progress: number
  previews: (string | null)[]
  done: boolean[]
  follow: boolean
  versionId: string | null
  job: { type: 'generate' } | { type: 'inpaint'; source: GenImage } | ActionJob
  importId?: string
}

export type GenFailKind = 'no_token' | 'generating' | 'too_long' | 'unchanged' | 'over_budget' | 'reference' | 'failed' | NaiErrorKind
export interface GenResult {
  images: GenImage[]
  error?: { kind: GenFailKind; message: string; quote?: ReturnType<typeof genPrice>; encodingSpent?: number }
}
class GenerationStopped extends Error {
  readonly reason: NonNullable<GenResult['error']>
  constructor(reason: NonNullable<GenResult['error']>) {
    super(reason.message)
    this.reason = reason
  }
}
const genFail = (kind: GenFailKind, message = ''): GenResult => ({ images: [], error: { kind, message } })

export interface InpaintJob {
  source: GenImage
  mask: Mask
  prefill: Uint8Array | null
  strength: number
}

interface GenState {
  history: Record<string, GenImage[] | undefined>
  /** Selection may be an image ID, an empty version ID or the NEXT_VERSION sentinel. */
  selected: Record<string, string | null | undefined>
  imageDocs: Set<string> | null
  closing: boolean
  switchingLibrary: boolean
  running: Running | null
  load(docId: string): Promise<void>
  select(docId: string, id: string | null): void
  follow(docId: string): void
  /** maxAnlas: send nothing when the price (as shown next to Generate) is above it. */
  generate(tabId: string, inpaint?: InpaintJob, maxAnlas?: number): Promise<GenResult>
  remove(docId: string, id: string): void
}

export const NEXT_VERSION = 'next'
export const stripFollow = { held: false }

export const imageUrl = (img: GenImage): string => imageStore.url(img.id)
export const imageBlob = (img: GenImage): Promise<Blob> => imageStore.blob(img.id)
const dropUrl = (id: string) => imageStore.forget(id)

export function mimeOf(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png'
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  return 'image/webp'
}

export function withDoc(set: Set<string> | null, docId: string, has: boolean): Set<string> | null {
  if (!set || set.has(docId) === has) return set
  const next = new Set(set)
  if (has) next.add(docId)
  else next.delete(docId)
  return next
}

export const byNewest = (a: GenImage, b: GenImage) => b.createdAt - a.createdAt || a.index - b.index

export function mergeImageHistory(stored: GenImage[], local: GenImage[]) {
  const byId = new Map(local.map((img) => [img.id, img]))
  for (const img of stored) byId.set(img.id, img)
  return [...byId.values()].sort(byNewest)
}

let lastKey = ''

/** The imported image a result descends from, when it belongs to no version. */
export function importRootOf(list: readonly GenImage[], img: GenImage): GenImage | null {
  let cur: GenImage | undefined = img
  for (let i = 0; cur && i < 64; i++) {
    if (cur.label === 'import') return cur
    if (cur.versionId || !cur.sourceId) return null
    const id: string = cur.sourceId
    cur = list.find((x) => x.id === id)
  }
  return null
}

export { vibeEncoded }

/** Reuse persisted model-specific Vibe encodings to avoid spending Anlas on the same encoding again. */
async function vibeFor(token: string, v: VibeRef, model: string, original?: Blob, beforeEncode?: () => void): Promise<string> {
  const key = vibeCodeKey(v.image, model, v.informationExtracted)
  const hit = await vibeCode(key)
  if (hit) return hit
  if (!original) throw new RefError('missing')
  beforeEncode?.()
  await putVibeCode(key, await encodeVibe(token, original, model, v.informationExtracted))
  return (await vibeCode(key))!
}

export async function withStoredRefs(token: string, body: GenerateBody, settings: DocSettings, quoted = useVibeCodes.getState().have, beforeEncode?: () => void) {
  const { vibes } = activeRefs(settings)
  await checkVibeCodes(vibes.map((v) => vibeCodeKey(v.image, body.model, v.informationExtracted)), quoted)
  const encoded = vibeEncoded(useVibeCodes.getState().have, body.model)
  const originals = new Map<string, Blob>()
  for (const v of vibes) {
    if (encoded(v)) continue
    const original = !v.encodedFor && await refBlob(v.image)
    if (!original) throw new RefError('missing')
    originals.set(v.image, original)
  }
  return withRefs(body, settings, { blob: refBlob, vibe: (v, model) => vibeFor(token, v, model, originals.get(v.image), beforeEncode) })
}

function refErrorToast(e: RefError) {
  if (e.kind === 'encoding') toast.error(tr('gen.errors.cannotReadVibeCode'))
  else if (e.kind === 'too-many') toast.error(tr('gen.errors.tooManyRefs'), { description: tr('gen.errors.removeRefs') })
  else toast.error(tr('gen.errors.cannotReadRef'), { description: tr('gen.errors.readdRef') })
}

export function genErrorToast(e: unknown, failed = tr('gen.errors.failed')) {
  if (e instanceof RefError) return refErrorToast(e)
  const err = e instanceof NaiError ? e : new NaiError('network', String(e))
  switch (err.kind) {
    case 'unauthorized':
      toast.error(tr('gen.account.invalidToken'), { description: tr('gen.errors.reenterToken') })
      break
    case 'anlas':
      toast.error(tr('gen.errors.insufficientAnlas'))
      break
    case 'busy':
      toast.error(tr('gen.errors.rateLimit'), { description: tr('gen.errors.retry') })
      break
    case 'network':
      toast.error(tr('settings.cannotConnectNai'), { description: tr('gen.errors.network') })
      break
    case 'timeout':
      toast.error(failed.replace(new RegExp(tr('gen.errors.failureSuffix') + '$'), tr('gen.errors.timeout')))
      break
    default:
      toast.error(failed, { description: err.message.replace(/training steps/g, 'Anlas') })
  }
}

export async function seedOf(blob: Blob, fallback: number): Promise<number> {
  try {
    const meta = await readImageMeta(blob)
    const c = JSON.parse(meta?.Comment ?? '{}') as { seed?: unknown }
    if (typeof c.seed === 'number') return c.seed
  } catch {
  }
  return fallback
}

export const genBusy = (state: GenState) => state.closing || state.switchingLibrary || state.running !== null

/** Reserve generation before draining writes. A successful switch keeps the reservation until reload. */
export async function switchLibrary(dir: string) {
  if (genBusy(useGen.getState())) return { error: tr('settings.cannotChangeWhileGenerating') }
  useGen.setState({ switchingLibrary: true })
  let switched = false
  try {
    flushDocWrites()
    const result = await changeLibraryDir(dir)
    switched = 'dir' in result
    return result
  } finally {
    if (!switched) useGen.setState({ switchingLibrary: false })
  }
}

/** Paid-request checks and acquisition of the shared running state must be synchronous to prevent concurrent charges. */
function prepare(tabId: string, job?: InpaintJob, maxAnlas?: number) {
  const nai = useNai.getState()
  if (!nai.token) return { kind: 'no_token' as const }
  if (genBusy(useGen.getState())) return { kind: 'generating' as const }
  const doc = structuredClone(getDocStore(tabId).getState().doc)
  const docId = docIdOf(doc, tabId)
  const eff = effectiveSettings(doc.settings)
  const g = eff.gen
  const size = job ? inpaintSize(job.source.width, job.source.height) : { width: g.width, height: g.height }
  const n = Math.min(doc.settings.gen.nSamples ?? 1, maxSamplesForSize(size.width, size.height))
  const account = pricingAccount(nai)
  if (job && !inpaintModelId(doc.settings)) return { kind: 'failed' as const }
  if ((job ? inpaintPrice(doc.settings, size, n, job.strength, account) : generationPrice(doc.settings, n, account)) === PRICE_TOO_LONG) return { kind: 'too_long' as const }
  // Price the snapshot that is sent. Encodings priced as cached are checked before sending (checkVibeCodes), so that part cannot grow.
  if (maxAnlas !== undefined && !job && genPrice(doc.settings, account, useVibeCodes.getState().have).parts.total > maxAnlas) return { kind: 'over_budget' as const }
  const seed = doc.settings.gen.seed ?? randomSeed()
  const plain = job
    ? buildInpaintRequest(doc, { seed, nSamples: n, straightAlpha: nai.straightAlpha, size, strength: job.strength })
    : buildGenerateRequest(doc, { seed, nSamples: n, straightAlpha: nai.straightAlpha })
  const key = job ? '' : JSON.stringify([plain, doc.settings.baseImage, doc.settings.vibes, doc.settings.characterRefs, doc.settings.gen.strength, doc.settings.gen.noise])
  if (!job && doc.settings.gen.seed !== null && key === lastKey) return { kind: 'unchanged' as const }
  return { doc, docId, eff, g, size, n, seed, plain, key }
}

export function genBlocked(tabId: string, maxAnlas?: number): GenFailKind | null {
  const p = prepare(tabId, undefined, maxAnlas)
  return p.kind ?? null
}

const loadedHistory = new Set<string>()
export const useGen = create<GenState>()((set, get) => ({
  history: {},
  selected: {},
  imageDocs: null,
  closing: false,
  switchingLibrary: false,
  running: null,

  load: async (docId) => {
    if (loadedHistory.has(docId)) return
    let stored: GenImage[]
    try {
      stored = await adoptLegacyImages(docId, await imageStore.list(docId))
    } catch {
      return
    }
    if (loadedHistory.has(docId)) return
    loadedHistory.add(docId)
    const list = mergeImageHistory(stored, get().history[docId] ?? [])
    set((s) => ({ history: { ...s.history, [docId]: list }, selected: { ...s.selected, [docId]: s.selected[docId] ?? list[0]?.id ?? null }, imageDocs: withDoc(s.imageDocs, docId, list.length > 0) }))
  },

  select: (docId, id) => {
    stripFollow.held = false
    set((s) => ({
      selected: { ...s.selected, [docId]: id },
      running: s.running?.docId === docId && s.running.follow ? { ...s.running, follow: false } : s.running,
    }))
  },

  follow: (docId) => {
    stripFollow.held = false
    set((s) => (s.running?.docId === docId && !s.running.follow ? { running: { ...s.running, follow: true } } : s))
  },

  generate: async (tabId, job, maxAnlas) => {
    const nai = useNai.getState()
    const p = prepare(tabId, job, maxAnlas)
    if (p.kind) {
      if (p.kind === 'unchanged') toast(tr('gen.errors.sameParameters'), { description: tr('gen.errors.fixedSeed') })
      return genFail(p.kind)
    }
    const { doc, docId, eff, g, size, n, seed, plain, key } = p
    // Another request can invalidate an encoding while this one is loading its history.
    const quotedCodes = useVibeCodes.getState().have
    await Promise.all([get().load(docId), loadVersions(docId)])
    // Recheck running after awaiting loads, then set it without another await to prevent concurrent paid requests.
    if (genBusy(get())) return genFail('generating')
    const batch = newId('b')
    const startedAt = Date.now()
    const model = job ? plain.model : naiModelId(eff)
    const skip = nai.rawIntermediates ? 0 : 5
    const showPreview = nai.stream
    const latestSteps = Array<number>(n).fill(0)
    // Inpaint results do not make versions: they hang after their source, in its version (or its import group).
    const matched = job ? null : findVersion(useVersions.getState().byDoc[docId] ?? [], doc)
    const importRoot = job && !job.source.versionId ? importRootOf(get().history[docId] ?? [], job.source) : null
    useParamsPanel.setState({ open: false })
    set({
      running: {
        tabId, docId, n, ...size, progress: 0, previews: Array(n).fill(null), done: Array(n).fill(false), follow: true,
        versionId: job ? (job.source.versionId ?? null) : (matched?.id ?? null),
        job: job ? { type: 'inpaint', source: job.source } : { type: 'generate' },
        ...(importRoot ? { importId: importRoot.id } : {}),
      },
    })
    const patch = (f: (r: Running) => Partial<Running>) => set((s) => (s.running ? { running: { ...s.running, ...f(s.running) } } : s))
    const saves: Promise<void>[] = []
    const made: GenImage[] = []
    let result: GenResult['error']
    let failed = false
    let first = true
    let version: DocVersion | null = null
    const sampleError = (i: number, message: string) => {
      failed = true
      result = { kind: 'failed', message: `image ${i + 1}: ${message}` }
      toast.error(tr('gen.errors.imageFailed', { v0: i + 1 }), { description: message })
    }

    try {
      // Acquire running before encoding Vibes because encoding also spends Anlas.
      const token = nai.token
      let encodingSpent = 0
      const checkBudget = () => {
        if (maxAnlas === undefined) return
        const live = useNai.getState()
        if (token !== live.token) throw new GenerationStopped({ kind: 'failed', message: 'NovelAI account changed during generation preparation.' })
        if (job) {
          const price = inpaintPrice(doc.settings, size, n, job.strength, pricingAccount(live))
          if (price > maxAnlas) throw new GenerationStopped({ kind: 'over_budget', message: '' })
          return
        }
        const quote = genPrice(doc.settings, pricingAccount(live), useVibeCodes.getState().have)
        // Newly cached encodings already consumed part of this call's budget.
        if (encodingSpent + quote.parts.total > maxAnlas)
          throw new GenerationStopped({ kind: 'over_budget', message: '', quote, encodingSpent })
      }
      const beforeEncode = () => {
        checkBudget()
        encodingSpent += VIBE_ENCODE_PRICE
      }
      const original = job ? await imageBlob(job.source) : null
      const inpaintFiles = job && original
        ? { image: await sourcePng(original, size), mask: await maskPng(job.mask, size) }
        : undefined
      // Inpainting supplies its own source image and sends no Vibes (inpaintRefs), so nothing here is encoded or charged for it.
      const refs = await withStoredRefs(token, plain, job ? inpaintRefs(inpaintSettings(eff)) : eff, quotedCodes, maxAnlas === undefined ? undefined : beforeEncode)
      const body = refs.body
      const files = { ...refs.files, ...inpaintFiles }
      checkBudget()
      await generateStream(token, body, {
        intermediate(i, step, img) {
          if (step < skip) return
          if (step > latestSteps[i]) latestSteps[i] = step
          if (!showPreview) return patch((r) => ({ progress: streamProgress(g, skip, latestSteps, r.done) }))
          const url = URL.createObjectURL(new Blob([img as BlobPart], { type: mimeOf(img) }))
          patch((r) => {
            const old = r.previews[i]
            if (old) URL.revokeObjectURL(old)
            const previews = [...r.previews]
            previews[i] = url
            return { previews, progress: streamProgress(g, skip, latestSteps, r.done) }
          })
        },
        final(i, img) {
          const raw = new Blob([img as BlobPart], { type: mimeOf(img) })
          if (!version && !job) {
            version = recordVersion(docId, doc, { kind: 'gen' })
            const id = version?.id ?? null
            patch(() => ({ versionId: id }))
          }
          const v = version
          const show = first
          first = false
          const merged = job && original ? composite(raw, original, job.mask, size, job.prefill) : Promise.resolve(raw)
          saves.push(
            (async () => {
              const blob = await merged
              const rec: GenImage = {
                id: newId('img'),
                tabId: docId,
                ...(job
                  ? { ...(job.source.versionId ? { versionId: job.source.versionId, version: job.source.version } : {}), label: 'inpaint' as const, sourceId: job.source.id }
                  : v ? { versionId: v.id, version: v.n } : {}),
                batch,
                index: i,
                createdAt: startedAt,
                seed: await seedOf(raw, seed + i),
                ...size,
                model,
                mime: blob.type,
                size: blob.size,
                doc,
              }
              try {
                await imageStore.put(rec, blob)
                lastKey = key
              } catch {
              }
              made.push(rec)
              set((s) => ({
                history: { ...s.history, [docId]: [rec, ...(s.history[docId] ?? [])].sort(byNewest) },
                imageDocs: withDoc(s.imageDocs, docId, true),
                selected: show && s.running?.follow !== false ? { ...s.selected, [docId]: rec.id } : s.selected,
              }))
            })().catch((e: unknown) => sampleError(i, e instanceof Error ? e.message : String(e))),
          )
          void merged.then((blob) => {
            const finalUrl = URL.createObjectURL(blob)
            patch((r) => {
              const old = r.previews[i]
              if (old) URL.revokeObjectURL(old)
              const previews = [...r.previews]
              previews[i] = finalUrl
              const done = [...r.done]
              done[i] = true
              return { previews, done, progress: streamProgress(g, skip, latestSteps, done) }
            })
          }).catch(() => {}) // Saving reports a failed composite independently of the preview.
        },
        sampleError,
      }, undefined, files)
      await Promise.allSettled(saves)
      const missing = get().running?.done.flatMap((d, i) => (d ? [] : [i + 1])) ?? []
      if (missing.length && !failed) {
        result = { kind: 'failed', message: `no image ${missing.join(', ')} came back` }
        toast.error(tr('gen.errors.missingImages', { v0: missing.join(tr('gen.refs.separator')) }))
      }
    } catch (e) {
      if (e instanceof GenerationStopped) return { images: [], error: e.reason }
      genErrorToast(e)
      await Promise.allSettled(saves)
      result = e instanceof RefError ? { kind: 'reference', message: e.kind } : e instanceof NaiError ? { kind: e.kind, message: e.message } : { kind: 'network', message: String(e) }
    } finally {
      get().running?.previews.forEach((u) => u && URL.revokeObjectURL(u))
      // Cleared only after every save above (try and catch): closing the window treats running = null as "images are written".
      set({ running: null })
      void useNai.getState().refresh()
    }
    return { images: made.sort((a, b) => a.index - b.index), ...(result ? { error: result } : {}) }
  },

  remove: (docId, id) => {
    const trash = useMarks.getState().trash
    const list = (get().history[docId] ?? []).filter((x) => !(x.id in trash))
    const at = list.findIndex((x) => x.id === id)
    if (at < 0) return
    const next = list.filter((x) => x.id !== id)
    if (get().selected[docId] === id || (get().selected[docId] ?? '') in trash) {
      set((s) => ({ selected: { ...s.selected, [docId]: (next[at] ?? next[at - 1])?.id ?? null } }))
    }
    moveImagesToTrash([id], () => {
      if (get().history[docId]?.some((x) => x.id === id)) get().select(docId, id)
    })
  },
}))

if (typeof window !== 'undefined')
  void imageStore
    .tabs()
    .catch(() => new Set<string>())
    .then((docs) => useGen.setState((s) => ({ imageDocs: s.imageDocs ? new Set([...docs, ...s.imageDocs]) : docs })))

export function forgetImages(ids: ReadonlySet<string>) {
  useGen.setState((s) => {
    let history = s.history
    let selected = s.selected
    let imageDocs = s.imageDocs
    for (const [docId, list] of Object.entries(s.history)) {
      if (!list?.some((x) => ids.has(x.id))) continue
      const next = list.filter((x) => !ids.has(x.id))
      history = { ...history, [docId]: next }
      imageDocs = withDoc(imageDocs, docId, next.length > 0)
      if (ids.has(selected[docId] ?? '')) selected = { ...selected, [docId]: next[0]?.id ?? null }
    }
    return { history, selected, imageDocs }
  })
  for (const id of ids) dropUrl(id)
}

export function useDocId(tabId: string): string {
  return useStore(getDocStore(tabId), (s) => docIdOf(s.doc, tabId))
}

export function useShownHistory(docId: string): GenImage[] | undefined {
  const list = useGen((s) => s.history[docId])
  const trash = useMarks((s) => s.trash)
  return useMemo(() => (list?.some((x) => x.id in trash) ? list.filter((x) => !(x.id in trash)) : list), [list, trash])
}

export function useShownSelectedId(docId: string): string | null {
  const list = useShownHistory(docId)
  const id = useGen((s) => s.selected[docId])
  const isVersion = useVersions((s) => !!id && (id === NEXT_VERSION || !!s.byDoc[docId]?.some((v) => v.id === id)))
  if (list?.some((x) => x.id === id)) return id ?? null
  return isVersion ? null : (list?.[0]?.id ?? null)
}

export function useHasImage(docId: string): boolean | null {
  const running = useGen((s) => s.running?.docId === docId)
  const list = useShownHistory(docId)
  const known = useGen((s) => (s.imageDocs ? s.imageDocs.has(docId) : null))
  if (running) return true
  return list ? list.length > 0 : known
}

export function useSelectedImage(docId: string): GenImage | null {
  const list = useShownHistory(docId)
  const id = useShownSelectedId(docId)
  return (id && list?.find((x) => x.id === id)) || null
}

export function useSelectedVersion(docId: string): DocVersion | null {
  const img = useSelectedImage(docId)
  const sel = useGen((s) => s.selected[docId])
  const list = useVersions((s) => s.byDoc[docId])
  return useMemo(() => {
    if (img) return imageVersion(img, list)
    return (sel && list?.find((v) => v.id === sel)) || null
  }, [img, sel, list])
}

export function useFollowing(docId: string): boolean {
  return useGen((s) => s.running?.docId === docId && s.running.follow)
}
