import { produce } from 'immer'
import { agentRefs } from '@/lib/agent-refs'
import { modelInfo } from '@/lib/nai-models'
import { baseImageSize } from '@/lib/nai-refs'
import { IMAGE_FILE_LIMIT, VIBE_TEXT_LIMIT } from '@/lib/ref-file-limits'
import { isVibeFileName } from '@/lib/vibe-file'
import type { GenParams, VibeRef } from '@/types'
import { readVibeSource, vibeRefOf } from './ref-files'
import { loadVibeCodes, putRefImage, putVibeCode, saveRefImage, useVibeCodes, type RefAssets } from './ref-images'
import { getDocStore, useTabs } from './tabs'

type Source = { image_id?: string; path?: string }
type Params = { strength?: number; information_extracted?: number; noise?: number; enabled?: boolean }
export type RefOp =
  | ({ op: 'add_vibe'; information_extracted?: number; strength?: number } & Source)
  | ({ op: 'set_base_image'; resize?: boolean; strength?: number; noise?: number } & Source)
  | ({ op: 'update'; id: string } & Params)
  | { op: 'remove'; id: string }

async function sourceFile({ path, image_id }: Source) {
  if ((path !== undefined) === (image_id !== undefined)) throw new Error('Specify exactly one of image_id or path.')
  if (path !== undefined && (typeof path !== 'string' || !path)) throw new Error('Expected a local file path.')
  if (image_id !== undefined && (typeof image_id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(image_id))) throw new Error('Invalid library image ID.')
  const response = await fetch(path ? `/api/agent/file?path=${encodeURIComponent(path)}` : `/api/images/${image_id}`, { redirect: 'error' })
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message ?? `Cannot read reference (${response.status}).`)
  const name = path?.split(/[/\\]/).pop() ?? image_id!
  const limit = isVibeFileName(name) ? VIBE_TEXT_LIMIT : IMAGE_FILE_LIMIT
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Reference file is too large.')
  const blob = await response.blob()
  if (blob.size > limit) throw new Error('Reference file is too large.')
  if (!isVibeFileName(name) && !['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) throw new Error('Expected PNG, JPEG or WebP.')
  return new File([blob], name, { type: blob.type })
}

function range(name: string, value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}.`)
  return value
}

function editVibe(v: VibeRef, p: Params) {
  if (p.noise !== undefined) throw new Error('Noise applies only to a base image.')
  if (p.information_extracted !== undefined && v.encodedFor && p.information_extracted !== v.informationExtracted)
    throw new Error('Cannot change information_extracted on an encoding-only Vibe.')
  v.strength = range('strength', p.strength === undefined ? v.strength : p.strength, -1, 1)
  v.informationExtracted = range('information_extracted', p.information_extracted === undefined ? v.informationExtracted : p.information_extracted, 0.01, 1)
  if (p.enabled !== undefined) {
    if (typeof p.enabled !== 'boolean') throw new Error('enabled must be boolean.')
    v.enabled = p.enabled
  }
}

function editBase(g: GenParams, p: Params) {
  if (p.enabled !== undefined || p.information_extracted !== undefined) throw new Error('A base image accepts only strength and noise.')
  if (p.strength !== undefined) g.strength = range('strength', p.strength, 0.01, 0.99)
  if (p.noise !== undefined) g.noise = range('noise', p.noise, 0, 0.99)
}

function openStore(tabId: string) {
  const { order, starts } = useTabs.getState()
  if (!order.includes(tabId) || starts.includes(tabId)) throw new Error('The target document is no longer open.')
  return getDocStore(tabId)
}

/** Prepare local assets in memory. Only apply() persists them and changes the document. */
export async function planRefOps(tabId: string, ops: readonly RefOp[]) {
  const store = openStore(tabId)
  const initial = store.getState().doc.settings
  let settings = initial
  const assets = new Map<string, RefAssets>()
  const changes: { op: RefOp['op']; id: string; status: string }[] = []
  const stage = (): RefAssets => ({ images: new Map(), codes: new Map() })
  for (const op of ops) {
    const before = settings
    if (op.op === 'add_vibe') {
      if (!modelInfo(settings.model).vibeTransfer) throw new Error('Switch the model to V4.5 first with edit_document to add a Vibe.')
      const items = await readVibeSource(await sourceFile(op))
      if (!items.length) throw new Error('No readable Vibes in the file.')
      for (const item of items) {
        const staged = stage()
        const v = await vibeRefOf(item, settings.model, staged)
        editVibe(v, op)
        const duplicate = settings.vibes?.some((x) => x.image === v.image)
        if (!duplicate) {
          assets.set(v.image, staged)
          settings = produce(settings, (s) => { (s.vibes ??= []).push(v) })
        }
        changes.push({ op: op.op, id: v.image, status: duplicate ? 'duplicate' : 'added' })
      }
    } else if (op.op === 'set_base_image') {
      if (op.resize !== undefined && typeof op.resize !== 'boolean') throw new Error('resize must be boolean.')
      const file = await sourceFile(op)
      if (isVibeFileName(file.name)) throw new Error('A base image requires PNG, JPEG or WebP.')
      const staged = stage()
      const ref = await putRefImage(file, staged)
      if (!assets.has(ref.image)) assets.set(ref.image, staged)
      settings = produce(settings, (s) => {
        if (s.baseImage?.image !== ref.image) s.baseImage = ref
        if (op.resize) Object.assign(s.gen, baseImageSize(ref, s.gen))
        editBase(s.gen, op)
      })
      changes.push({ op: op.op, id: ref.image, status: before === settings ? 'unchanged' : 'set' })
    } else {
      if (op.op !== 'remove' && op.op !== 'update') throw new Error('Unknown reference operation.')
      if (!op.id) throw new Error('A reference ID is required.')
      if (settings.characterRefs?.some((c) => c.image === op.id)) throw new Error('Precise references are read-only.')
      const base = settings.baseImage?.image === op.id
      const i = settings.vibes?.findIndex((v) => v.image === op.id) ?? -1
      if (base && i >= 0) throw new Error('Ambiguous ID shared by a base image and a Vibe.')
      if (!base && i < 0) throw new Error('Unknown reference ID.')
      settings = produce(settings, (s) => {
        if (op.op === 'remove') {
          if (base) delete s.baseImage
          else s.vibes!.splice(i, 1)
        } else if (base) editBase(s.gen, op)
        else editVibe(s.vibes![i], op)
      })
      changes.push({ op: op.op, id: op.id, status: settings === before ? 'unchanged' : op.op === 'remove' ? 'removed' : 'updated' })
    }
  }
  if (settings.vibes?.length) await loadVibeCodes()
  const retained = new Set([settings.baseImage?.image, ...(settings.vibes ?? []).map((v) => v.image)])
  const pending = [...assets].filter(([id]) => retained.has(id)).map(([, data]) => data)
  const summary = agentRefs(settings, new Set([...useVibeCodes.getState().have, ...pending.flatMap((a) => [...a.codes.keys()])]))
  const check = () => {
    if (openStore(tabId) !== store || store.getState().doc.settings !== initial) throw new Error('Document settings changed. Read the document and retry.')
  }
  check()
  async function apply() {
    check()
    if (settings !== initial) {
      for (const a of pending) {
        for (const [id, blob] of a.images) await saveRefImage(id, blob)
        for (const [key, blob] of a.codes) if (!useVibeCodes.getState().have.has(key)) await putVibeCode(key, blob)
      }
      check()
      store.getState().updateSettings({ gen: settings.gen, vibes: settings.vibes, baseImage: settings.baseImage })
    }
    return { changes, summary: agentRefs(settings, useVibeCodes.getState().have) }
  }
  return { settings, changes, summary, apply }
}
