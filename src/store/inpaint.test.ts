import { expect, it, vi } from 'vitest'
import { readPixels } from '@/lib/inpaint-image'
import { blankDoc } from './sample'
import type { GenImage } from './gen'
import { closeInpaint, currentSession, editMask, endInpaint, finishInpaint, maskOf, openInpaint, redoMask, runInpaint, undoMask, useInpaint } from './inpaint'

const gen = vi.hoisted(() => ({ running: false, generate: vi.fn(async () => ({ images: [] })) }))
vi.mock('@/lib/inpaint-image', () => ({ readPixels: vi.fn() }))
vi.mock('./gen', () => ({ imageBlob: async () => new Blob(), useGen: { getState: () => gen } }))
vi.mock('./tabs', () => ({ getDocStore: () => ({ getState: () => ({ doc: blankDoc() }) }) }))

const img: GenImage = { id: 'image', tabId: 'doc', batch: 'b', index: 0, createdAt: 1, seed: 0, width: 8, height: 8, model: 'v5-full', mime: 'image/png', size: 1, doc: blankDoc() }
const pixels = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4) }
const wide = (w: number) => ({ width: w, height: 8, data: new Uint8ClampedArray(w * 8 * 4).fill(255) })

it('Done keeps the mask and enters the inpaint state; Exit drops only that visit\'s changes', async () => {
  vi.mocked(readPixels).mockResolvedValueOnce(pixels).mockResolvedValueOnce({ ...pixels })
  await openInpaint('tab', 'doc', img)
  const session = currentSession()!
  expect(useInpaint.getState().open?.px).toBe(pixels)
  expect([...session.mask.grid]).toEqual([1])
  finishInpaint()
  expect(useInpaint.getState().open).toBeNull()
  expect(useInpaint.getState().active.doc).toBe(img)
  expect(session).not.toHaveProperty('px')
  await openInpaint('tab', 'doc', img)
  expect(readPixels).toHaveBeenCalledTimes(2)
  expect(currentSession()).toBe(session)
  editMask((mask) => mask.grid.fill(0))
  undoMask()
  redoMask()
  expect([...session.mask.grid]).toEqual([0])
  finishInpaint()
  expect(useInpaint.getState().open).not.toBeNull()
  closeInpaint()
  expect([...session.mask.grid]).toEqual([1])
  expect(session.undo).toEqual([])
  expect(useInpaint.getState().active.doc).toBe(img)
  endInpaint('doc')
  expect(useInpaint.getState().active.doc).toBeUndefined()
  expect(maskOf(img.id)).toBe(session)
})

it('keeps the editor closed if generation starts during pixel decoding', async () => {
  vi.mocked(readPixels).mockImplementationOnce(async () => {
    gen.running = true
    return pixels
  })
  try {
    await openInpaint('tab', 'doc', { ...img, id: 'decoding' })
    expect(useInpaint.getState().open).toBeNull()
  } finally {
    gen.running = false
  }
})

it('rolls the source again with its mask, and a result starts from a blank mask as a new source', async () => {
  const source = { ...img, id: 'source', width: 16 }
  const result = { ...img, id: 'result', width: 16, label: 'inpaint' as const, sourceId: 'source' }
  vi.mocked(readPixels).mockImplementation(async () => wide(16))
  try {
    await openInpaint('tab', 'doc2', source)
    expect(await runInpaint('tab', 'doc2')).toBeNull()
    editMask((mask) => (mask.grid[1] = 1))
    finishInpaint()
    useInpaint.setState({ strength: 0.5 })
    await runInpaint('tab', 'doc2')
    await runInpaint('tab', 'doc2', 0)
    expect(gen.generate).toHaveBeenCalledTimes(2)
    expect(gen.generate).toHaveBeenLastCalledWith('tab', expect.objectContaining({ source, strength: 0.5 }), 0)
    const job = (gen.generate.mock.calls[0] as unknown[])[1] as { mask: { grid: Uint8Array } }
    expect([...job.mask.grid]).toEqual([0, 1])
    expect(job.mask.grid).not.toBe(maskOf('source')!.mask.grid)
    await openInpaint('tab', 'doc2', result)
    expect([...currentSession()!.mask.grid]).toEqual([0, 0])
    closeInpaint()
    expect(maskOf('result')).toBeNull()
    expect(useInpaint.getState().active.doc2).toBe(source)
    await openInpaint('tab', 'doc2', result)
    editMask((mask) => (mask.grid[0] = 1))
    finishInpaint()
    expect(useInpaint.getState().active.doc2).toBe(result)
    expect([...maskOf('source')!.mask.grid]).toEqual([0, 1])
  } finally {
    vi.mocked(readPixels).mockReset()
    useInpaint.setState({ strength: 1 })
  }
})
