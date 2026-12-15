import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { INFLATE_LIMIT } from '@/lib/inflate'
import { IMAGE_FILE_LIMIT } from '@/lib/import-budget'
import { CHARACTER_REF_DEFAULT, vibeDefaults } from '@/lib/nai-refs'
import { characterZipEntries, parseCharacterZip, parseVibeText, VIBE_ENCODED_LIMIT } from '@/lib/vibe-file'
import { readZip, ZIP_MAX_ENTRIES } from '@/lib/zip'
import { defaultSettings } from './doc'
import * as images from './ref-images'
import { exportCharacterZip, exportVibe, exportVibeBundle } from './ref-files'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const ref = { image: 'a', width: 64, height: 64 }
const precise = { ...ref, ...CHARACTER_REF_DEFAULT }
const vibe = { ...ref, ...vibeDefaults('v45-full') }
const settings = { ...defaultSettings(), model: 'v45-full' as const }
const click = vi.fn()
const file = () => vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.stubGlobal('document', { createElement: () => ({ click }) })
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test')
  vi.spyOn(images, 'refBlob').mockResolvedValue(new Blob(['abc'], { type: 'image/png' }))
  vi.spyOn(images, 'vibeCodesOf').mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('rejects a bundle over the combined encoded limit before loading the next image', async () => {
  vi.spyOn(images, 'vibeCodesOf').mockResolvedValue([{ key: 'k', model: '4-5-full', info: 0.7 }])
  vi.spyOn(images, 'vibeCode').mockResolvedValue('A'.repeat(VIBE_ENCODED_LIMIT / 2))
  await exportVibeBundle({ ...settings, vibes: ['a', 'b', 'c'].map((image) => ({ ...vibe, image })) })
  expect(images.refBlob).toHaveBeenCalledTimes(2)
  expect(toast.error).toHaveBeenCalledWith('文件超出导入上限，请分批导出')
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

it.each(['vibe', 'zip'])('checks individual image size before reading the %s source', async (format) => {
  const blob = new Blob()
  Object.defineProperty(blob, 'size', { value: IMAGE_FILE_LIMIT + 1 })
  vi.mocked(images.refBlob).mockResolvedValue(blob)
  const read = vi.spyOn(blob, 'arrayBuffer')
  if (format === 'vibe') await exportVibe(settings, vibe)
  else await exportCharacterZip({ ...settings, characterRefs: [precise] })
  expect(read).not.toHaveBeenCalled()
  expect(click).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith('文件超出导入上限，无法导出')
})

it('checks single Vibe exports even when only the cached encoding pushes them over the limit', async () => {
  vi.spyOn(images, 'vibeCodesOf').mockResolvedValue([{ key: 'k', model: '4-5-full', info: 0.7 }])
  vi.spyOn(images, 'vibeCode').mockResolvedValue('A'.repeat(VIBE_ENCODED_LIMIT))
  await exportVibe(settings, vibe)
  expect(toast.error).toHaveBeenCalledWith('文件超出导入上限，无法导出')
  expect(click).not.toHaveBeenCalled()
})

it('excludes disabled Vibes from both the budget and the saved bundle', async () => {
  await exportVibeBundle({ ...settings, vibes: [vibe, { ...vibe, image: 'b', enabled: false }] })
  expect(images.refBlob).toHaveBeenCalledOnce()
  expect(click).toHaveBeenCalledOnce()
  expect(parseVibeText(await file().text())).toMatchObject([{ image: btoa('abc') }])
})

it.each([0, 1])('counts ZIP metadata at the exact uncompressed boundary plus %i byte', async (extra) => {
  // Simulate large files with small backing buffers so the test never allocates a full-size archive.
  const items = [precise, { ...precise, image: 'b', enabled: false }]
  const metadata = characterZipEntries(items.map((c) => ({ ...c, type: 'image/png', data: new Uint8Array() })))[2]
  const sizes = [IMAGE_FILE_LIMIT, INFLATE_LIMIT - IMAGE_FILE_LIMIT - metadata.data.length + extra]
  vi.mocked(images.refBlob).mockImplementation(async () => {
    const blob = new Blob(['abc'], { type: 'image/png' })
    Object.defineProperty(blob, 'size', { value: sizes.shift() })
    return blob
  })
  await exportCharacterZip({ ...settings, characterRefs: items })
  if (extra) {
    expect(toast.error).toHaveBeenCalledWith('文件超出导入上限，请分批导出')
    expect(click).not.toHaveBeenCalled()
  } else {
    expect(click).toHaveBeenCalledOnce()
    expect(parseCharacterZip(await readZip(await file().arrayBuffer()))).toMatchObject([{ enabled: true }, { enabled: false }])
  }
})

it('reserves the last ZIP entry for metadata before loading any images', async () => {
  await exportCharacterZip({ ...settings, characterRefs: Array.from({ length: ZIP_MAX_ENTRIES }, () => precise) })
  expect(images.refBlob).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith('文件超出导入上限，请分批导出')
  expect(click).not.toHaveBeenCalled()
})
