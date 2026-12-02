// Encoding keys use vibe-enc:<first 24 hash characters>:<model without nai-diffusion->:<information level> to fit the 100-character path limit.
import { create } from 'zustand'
import { IMAGE_CACHE_LIMIT, ImageUrlCache, useCachedImageUrl } from '@/lib/image-url-cache'
import { checkImageFile, checkImageSize } from '@/lib/import-budget'
import { RefError } from '@/lib/ref-request'
import type { RefImage } from '@/types'
import { assetStore } from './storage'

const REF = 'ref-img:'
const ENC = 'vibe-enc:'

export async function sha256Hex(data: BufferSource): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const blobs = new Map<string, Blob>()

function remember<T>(cache: Map<string, T>, key: string, value: T): T {
  cache.delete(key)
  cache.set(key, value)
  if (cache.size > IMAGE_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return value
}

export type RefAssets = { images: Map<string, Blob>; codes: Map<string, Blob> }

export async function putRefImage(blob: Blob, staged?: RefAssets): Promise<RefImage> {
  await checkImageFile(blob)
  const image = await sha256Hex(await blob.arrayBuffer())
  const size = await referenceSize(blob)
  await saveRefImage(image, blob, staged)
  return { image, ...size }
}

export async function putRefImageAs(image: string, blob: Blob, staged?: RefAssets): Promise<{ width: number; height: number }> {
  await checkImageFile(blob)
  const size = await referenceSize(blob)
  await saveRefImage(image, blob, staged)
  return size
}

export async function saveRefImage(image: string, blob: Blob, staged?: RefAssets) {
  if (staged) staged.images.set(image, blob)
  else if (!blobs.has(image)) {
    await assetStore.set(REF + image, blob)
    remember(blobs, image, blob)
  }
}

async function referenceSize(blob: Blob) {
  const bmp = await createImageBitmap(blob)
  try {
    checkImageSize(bmp.width, bmp.height)
    return { width: bmp.width, height: bmp.height }
  } finally {
    bmp.close()
  }
}

export async function refBlob(image: string): Promise<Blob | undefined> {
  const hit = blobs.get(image)
  if (hit) return remember(blobs, image, hit)
  const b = await assetStore.get<Blob>(REF + image).catch(() => undefined)
  if (b) remember(blobs, image, b)
  return b
}

export const refImageUrls = new ImageUrlCache(async (image) => {
  const blob = await refBlob(image)
  return blob ? URL.createObjectURL(blob) : null
})

export function useRefUrl(image: string): string | null {
  return useCachedImageUrl(refImageUrls, image)
}

export { vibeCodeKey } from '@/lib/nai-refs'

export const useVibeCodes = create<{ have: Set<string> }>(() => ({ have: new Set() }))

const codes = new Map<string, string>()

let loading: Promise<void> | null = null
export function loadVibeCodes(): Promise<void> {
  loading ??= assetStore
    .keys(ENC)
    .then((ks) => useVibeCodes.setState((s) => ({ have: new Set([...s.have, ...ks.map((k) => k.slice(ENC.length))]) })))
    .catch(() => {
      loading = null
    })
  return loading
}

export async function vibeCode(key: string): Promise<string | null> {
  const hit = codes.get(key)
  if (hit) return remember(codes, key, hit)
  await loadVibeCodes()
  if (!useVibeCodes.getState().have.has(key)) return null
  const b = await assetStore.get<Blob>(ENC + key).catch(() => undefined)
  if (!b?.size) return null
  const s = await blobBase64(b).catch(() => null)
  if (!s) return null
  return remember(codes, key, s)
}

/** Read every indexed encoding before the first paid request in a batch. */
export async function checkVibeCodes(keys: string[], quoted: ReadonlySet<string>) {
  if (!keys.length) return
  await loadVibeCodes()
  const { have } = useVibeCodes.getState()
  const unreadable = new Set<string>()
  for (const key of keys) {
    if ((quoted.has(key) || have.has(key)) && !(await vibeCode(key))) unreadable.add(key)
  }
  if (unreadable.size) {
    useVibeCodes.setState((s) => ({ have: new Set([...s.have].filter((key) => !unreadable.has(key))) }))
    throw new RefError('encoding')
  }
}

export async function vibeCodesOf(image: string): Promise<{ model: string; info: number; key: string }[]> {
  await loadVibeCodes()
  const head = `${image.slice(0, 24)}:`
  return [...useVibeCodes.getState().have]
    .filter((k) => k.startsWith(head))
    .map((key) => {
      const [, model, info] = key.split(':')
      return { model, info: Number(info), key }
    })
}

export async function putVibeCode(key: string, data: Blob, staged?: RefAssets) {
  if (staged) return void staged.codes.set(key, data)
  await assetStore.set(ENC + key, new Blob([data], { type: 'application/octet-stream' }))
  remember(codes, key, await blobBase64(data))
  useVibeCodes.setState((s) => ({ have: new Set([...s.have, key]) }))
}

export async function blobBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
