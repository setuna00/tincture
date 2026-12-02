import { expect, it, vi } from 'vitest'
import { readPixels } from '@/lib/inpaint-image'
import { blankDoc } from './sample'
import type { GenImage } from './gen'
import { closeInpaint, currentSession, editMask, openInpaint, redoMask, undoMask, useInpaint } from './inpaint'

const gen = vi.hoisted(() => ({ running: false }))
vi.mock('@/lib/inpaint-image', () => ({ readPixels: vi.fn() }))
vi.mock('./gen', () => ({ imageBlob: async () => new Blob(), useGen: { getState: () => gen } }))
vi.mock('./tabs', () => ({ getDocStore: () => ({ getState: () => ({ doc: blankDoc() }) }) }))

const img: GenImage = { id: 'image', tabId: 'doc', batch: 'b', index: 0, createdAt: 1, seed: 0, width: 8, height: 8, model: 'v5-full', mime: 'image/png', size: 1, doc: blankDoc() }
const pixels = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4) }

it('releases pixels on close and reloads them without repeating prefill or resetting history', async () => {
  vi.mocked(readPixels).mockResolvedValueOnce(pixels).mockResolvedValueOnce({ ...pixels })
  await openInpaint('tab', 'doc', img)
  const session = currentSession()!
  expect(useInpaint.getState().open?.px).toBe(pixels)
  expect([...session.mask.grid]).toEqual([1])
  editMask((mask) => mask.grid.fill(0))
  closeInpaint()
  expect(useInpaint.getState().open).toBeNull()
  expect(session).not.toHaveProperty('px')
  await openInpaint('tab', 'doc', img)
  expect(readPixels).toHaveBeenCalledTimes(2)
  expect(currentSession()).toBe(session)
  expect([...session.mask.grid]).toEqual([0])
  undoMask()
  expect([...session.mask.grid]).toEqual([1])
  redoMask()
  expect([...session.mask.grid]).toEqual([0])
  closeInpaint()
})

it('keeps the editor closed if generation starts during pixel decoding', async () => {
  vi.mocked(readPixels).mockImplementationOnce(async () => {
    gen.running = true
    return pixels
  })
  try {
    await openInpaint('tab', 'doc', img)
    expect(useInpaint.getState().open).toBeNull()
  } finally {
    gen.running = false
  }
})
