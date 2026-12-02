import { t as tr } from '@/i18n'
// Keep state exports outside component modules so React Fast Refresh does not reload the entire page.
import { create } from 'zustand'
import { toast } from 'sonner'
import { TooLargeError } from '@/lib/inflate'
import { metaSource, parseNaiImage, readImageMeta, type ImageMeta, type ParsedNaiImage } from '@/lib/nai-image'

export interface PendingImport {
  file: File
  url: string
  parsed: ParsedNaiImage
}
export const useImport = create<{ pending: PendingImport | null; open: boolean }>(() => ({ pending: null, open: false }))
export const closeImport = () => useImport.setState({ open: false })

export const isImage = (f: File) => f.type.startsWith('image/') || /\.(png|webp|jpe?g)$/i.test(f.name)

const unsupportedSource = (name: string) => ({
  get title() { return tr('editor.import.thisImageWasGeneratedByNotNai', { v0: name }) },
  get description() { return tr('editor.import.onlyImagesGeneratedByNaiAreSupported') },
})
export const IMPORT_ISSUE = {
  other: { get title() { return tr('editor.import.noImageMetadataFound') }, get description() { return tr('editor.import.useTheOriginalImageDownloadedFromNai') } },
  webui: unsupportedSource('WebUI（A1111 / Forge）'),
  comfyui: unsupportedSource('ComfyUI'),
  large: { get title() { return tr('editor.import.cannotReadImageMetadata') }, get description() { return tr('editor.import.fileTooLarge') } },
}

export async function readMetaOrLarge(file: Blob): Promise<ImageMeta | 'large' | null> {
  try {
    return await readImageMeta(file)
  } catch (e) {
    return e instanceof TooLargeError ? 'large' : null
  }
}

export async function importImageFiles(files: File[]) {
  const file = files[0]
  if (!file) return
  if (files.length > 1) toast(tr('editor.import.onlyOneImageCanBeImportedAt'))
  if (!isImage(file)) return void toast.error(tr('editor.import.notAnImageFile'), { description: tr('editor.import.importPromptsAndParametersFromNaiGenerated') })
  const meta = await readMetaOrLarge(file)
  const src = meta === 'large' ? meta : meta && metaSource(meta)
  if (src !== 'nai' || !meta || meta === 'large') {
    const issue = IMPORT_ISSUE[src && src !== 'nai' ? src : 'other']
    return void toast.error(issue.title, { description: issue.description })
  }
  const prev = useImport.getState().pending
  if (prev) URL.revokeObjectURL(prev.url)
  useImport.setState({ pending: { file, url: URL.createObjectURL(file), parsed: parseNaiImage(meta) }, open: true })
}
