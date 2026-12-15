import { beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { blankDoc } from './sample'
import { stripFollow, useGen } from './gen'
import { markPurging, moveImagesToTrash, useMarks } from './gallery-marks'
import { IMPORTED, openImage, restoreImages, useGallery, useGalleryUi } from './gallery'
import { useTabs } from './tabs'
import { imageStore, versionStore, type GenImage } from './storage'
import { loadVersions, recordAiVersion, recordVersion, useVersions } from './versions'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))

const docId = 'history-trash-test'
const images = ['a', 'b', 'c', 'd'].map((id, index): GenImage => ({ id, tabId: docId, batch: 'batch', index, createdAt: 4 - index, seed: index, width: 64, height: 64, model: '', mime: 'image/webp', size: 1, doc: blankDoc() }))

beforeEach(() => {
  vi.clearAllMocks()
  useMarks.setState({ trash: { b: 1 }, fav: {} })
  useGen.setState({ history: { [docId]: images }, selected: { [docId]: 'a' } })
  useGalleryUi.getState().set({ selected: ['d'], anchor: 'd' })
})

it('blocks restore and toast undo only while a permanent delete is in flight', () => {
  moveImagesToTrash(['a'])
  const notice = vi.mocked(toast).mock.calls[0][1]
  markPurging('a', true)
  try {
    restoreImages(['a'])
    expect(toast).toHaveBeenCalledOnce()
    const action = notice?.action
    if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Missing undo')
    action.onClick({} as Parameters<typeof action.onClick>[0])
    expect(useMarks.getState().trash).toHaveProperty('a')
    restoreImages(['b'])
    expect(useMarks.getState().trash).not.toHaveProperty('b')
  } finally {
    markPurging('a', false)
  }
  restoreImages(['a'])
  expect(useMarks.getState().trash).not.toHaveProperty('a')
})

it('keeps an unreadable imported image in its gallery without creating a version or tab', async () => {
  const img = { ...images[0], tabId: IMPORTED }
  useGallery.setState({ images: [img] })
  const tabs = useTabs.getState()
  const versions = useVersions.getState()
  const history = useGen.getState().history
  vi.spyOn(imageStore, 'blob').mockRejectedValueOnce(new Error('missing'))
  try {
    await openImage(img)
    expect(useGallery.getState().images).toEqual([img])
    expect(useGen.getState().history).toBe(history)
    expect(useTabs.getState()).toBe(tabs)
    expect(useVersions.getState()).toBe(versions)
    expect(toast.error).toHaveBeenCalled()
  } finally {
    vi.mocked(imageStore.blob).mockRestore()
  }
})

it('retries failed history and gallery loads even when local images arrive before the retry', async () => {
  const list = vi.spyOn(imageStore, 'list').mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
  try {
    useGen.setState({ history: {} })
    useGallery.setState({ images: null })
    const history = () => useGen.getState().load(docId)
    const gallery = () => useGallery.getState().load()
    await Promise.all([history(), gallery()])
    expect(useGen.getState().history[docId]).toBeUndefined()
    expect(useGallery.getState().images).toBeNull()
    useGen.setState({ history: { [docId]: [images[0]] } })
    list.mockResolvedValue([images[1]])
    await Promise.all([history(), gallery()])
    expect(useGen.getState().history[docId]).toEqual(images.slice(0, 2))
    expect(useGallery.getState().images).toEqual(images.slice(0, 2))
    await Promise.all([history(), gallery()])
    expect(list).toHaveBeenCalledTimes(4)
  } finally {
    list.mockRestore()
  }
})

it('retries a failed version list before assigning the next version number', async () => {
  const snapshot = blankDoc()
  const v = { id: 'saved', docId, kind: 'gen' as const, n: 7, createdAt: 1, snapshot }
  const list = vi.spyOn(versionStore, 'list').mockRejectedValueOnce(new Error('offline')).mockResolvedValue([v])
  try {
    await loadVersions(docId)
    expect(useVersions.getState().byDoc[docId]).toBeUndefined()
    expect(recordVersion(docId, snapshot, { kind: 'gen' })).toBeNull()
    expect(await Promise.all([loadVersions(docId), loadVersions(docId)])).toEqual([[v], [v]])
    const changed = structuredClone(snapshot)
    changed.settings.gen.steps++
    expect(recordVersion(docId, changed, { kind: 'gen' })?.n).toBe(8)
    expect(list).toHaveBeenCalledTimes(2)
  } finally {
    list.mockRestore()
  }
})

it('retries an AI snapshot against saved versions and reports persistent read failures', async () => {
  const snapshot = blankDoc()
  const prior = { id: 'saved', docId: 'ai-retry', kind: 'gen' as const, n: 7, createdAt: 1, snapshot }
  const list = vi.spyOn(versionStore, 'list').mockRejectedValue(new Error('offline')).mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce([prior])
  const put = vi.spyOn(versionStore, 'put').mockResolvedValue(undefined)
  try {
    const changed = structuredClone(snapshot)
    changed.settings.gen.steps++
    await recordAiVersion(prior.docId, changed, 2, 'request')
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ n: 8, kind: 'ai', snapshot: changed, aiCount: 2, aiRequest: 'request' }))
    expect(toast.error).not.toHaveBeenCalled()
    await recordAiVersion('ai-offline', snapshot, 1)
    expect(toast.error).toHaveBeenCalledOnce()
    expect(put).toHaveBeenCalledOnce()
    expect(useVersions.getState().byDoc['ai-offline']).toBeUndefined()
  } finally {
    list.mockRestore()
    put.mockRestore()
  }
})

it('releases the history strip on explicit selection and follow', () => {
  stripFollow.held = true
  useGen.getState().select(docId, 'c')
  expect(stripFollow.held).toBe(false)
  stripFollow.held = true
  useGen.getState().follow(docId)
  expect(stripFollow.held).toBe(false)
})

it('trashes without deleting records or files and skips hidden neighbors', () => {
  const remove = vi.spyOn(imageStore, 'remove')
  useGen.getState().remove(docId, 'a')
  expect(useMarks.getState().trash.a).toBeTypeOf('number')
  expect(useGen.getState().history[docId]).toBe(images)
  expect(useGen.getState().selected[docId]).toBe('c')
  expect(useGalleryUi.getState().selected).toEqual(['d'])
  expect(remove).not.toHaveBeenCalled()
  remove.mockRestore()
})

it('undo restores and reselects the image without changing other trash marks', () => {
  useGen.getState().remove(docId, 'a')
  const options = vi.mocked(toast).mock.calls.at(-1)?.[1]
  const action = options?.action
  if (!action || typeof action !== 'object' || !('onClick' in action)) throw new Error('Missing undo action')
  action.onClick({} as Parameters<typeof action.onClick>[0])
  expect(useMarks.getState().trash).toEqual({ b: 1 })
  expect(useGen.getState().selected[docId]).toBe('a')
})

it('selects the previous visible image when deleting the last one', () => {
  useGen.setState({ selected: { [docId]: 'd' } })
  useGen.getState().remove(docId, 'd')
  expect(useGen.getState().selected[docId]).toBe('c')
})

it('ignores an already trashed or foreign image', () => {
  useGen.getState().remove(docId, 'b')
  useGen.getState().remove(docId, 'foreign')
  expect(toast).not.toHaveBeenCalled()
  expect(useMarks.getState().trash).toEqual({ b: 1 })
})
