import { t as tr } from '@/i18n'
import { assetStore } from '@/store/storage'
import { nanoid } from 'nanoid'
import { isExampleImage, paintExampleImage } from './example-images'
import { ImageUrlCache, useCachedImageUrl } from './image-url-cache'

const PREFIX = 'tpl-img:'
const MAX_EDGE = 1024

export async function prepareImage(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * k))
  const h = Math.max(1, Math.round(bmp.height * k))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(tr('library.templateImages.canvasUnavailable'))
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85))
  if (!out) throw new Error(tr('library.templateImages.imageEncodingFailed'))
  return out
}

/** Keep images created this session even without references; toast undo may still restore them. */
const savedThisSession = new Set<string>()

export async function saveTemplateImage(blob: Blob): Promise<string> {
  const key = `${PREFIX}${nanoid(10)}`
  savedThisSession.add(key)
  await assetStore.set(key, blob)
  return key
}

/** Original image bytes for export; example images are painted on demand. */
export async function templateImageBlob(key: string | undefined): Promise<Blob | undefined> {
  if (!key) return undefined
  if (!isExampleImage(key)) return (await assetStore.get<Blob>(key)) ?? undefined
  const image = templateImageUrls.acquire(key)
  try {
    const url = await image.ready
    return url ? await (await fetch(url)).blob() : undefined
  } finally {
    image.release()
  }
}

export const templateImageUrls = new ImageUrlCache(async (key) => {
  if (isExampleImage(key)) return paintExampleImage(key)
  const blob = await assetStore.get<Blob>(key)
  return blob ? URL.createObjectURL(blob) : null
})

export function useTemplateImage(key: string | undefined): string | null {
  return useCachedImageUrl(templateImageUrls, key)
}

/** Collect only images unreferenced both at startup and now; retain session-created images for undo. */
export async function gcTemplateImages(atStart: Iterable<string>, used: () => Iterable<string>) {
  try {
    const all = await assetStore.keys(PREFIX)
    const keep = new Set([...atStart, ...used(), ...savedThisSession])
    await Promise.all(all.filter((k) => !keep.has(k)).map((k) => assetStore.del(k)))
  } catch {
  }
}
