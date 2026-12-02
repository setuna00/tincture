import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { planRefOps, type RefOp } from './agent-refs'
import { createDocStore } from './doc'
import { sampleDoc } from './sample'
import { assetStore } from './storage'

let store: ReturnType<typeof createDocStore>
vi.mock('./tabs', () => ({ getDocStore: () => store, useTabs: { getState: () => ({ order: ['tab'], starts: [] }) } }))
const fetchFile = vi.fn()
const plan = (...ops: RefOp[]) => planRefOps('tab', ops)
const add = { op: 'add_vibe', image_id: 'img_a' } as const
const base = { op: 'set_base_image', path: 'D:/test image.webp' } as const
const settings = () => store.getState().doc.settings
beforeEach(() => {
  const doc = sampleDoc()
  doc.settings.model = 'v45-full'
  store = createDocStore(doc)
  vi.clearAllMocks()
  vi.spyOn(assetStore, 'set').mockResolvedValue(undefined)
  vi.spyOn(assetStore, 'keys').mockResolvedValue([])
  vi.stubGlobal('fetch', fetchFile.mockImplementation(() => new Response('pixels', { headers: { 'content-type': 'image/webp' } })))
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1024, height: 512, close() {} }))
})
afterEach(() => vi.unstubAllGlobals())

it('previews without writing, reports duplicates, applies in one undo step and edits existing Vibes on V5', async () => {
  const initial = settings()
  const p = await plan(add, add)
  expect(fetchFile.mock.calls.map(([url]) => url)).toEqual(['/api/images/img_a', '/api/images/img_a'])
  expect(assetStore.set).not.toHaveBeenCalled()
  expect(settings()).toBe(initial)
  expect(p.changes.map((c) => c.status)).toEqual(['added', 'duplicate'])
  const { summary } = await p.apply()
  expect(summary).toEqual(p.summary)
  expect(summary.cost.encodeAnlas).toBe(2)
  const [{ id }] = summary.vibes
  const history = store.temporal.getState()
  expect(history.pastStates).toHaveLength(1)
  history.undo()
  expect(settings()).toEqual(initial)
  history.redo()
  expect((await (await plan(add)).apply()).changes[0].status).toBe('duplicate')
  expect(store.temporal.getState().pastStates).toHaveLength(1)
  store.getState().updateSettings({ model: 'v5-full' })
  fetchFile.mockClear()
  await expect(plan(add)).rejects.toThrow(/V4.5.*edit_document/)
  expect(fetchFile).not.toHaveBeenCalled()
  await expect(plan({ op: 'update', id, information_extracted: 0 })).rejects.toThrow(/information_extracted/)
  await expect(plan({ op: 'update', id, strength: 1.01 })).rejects.toThrow(/strength/)
  const edit = await plan({ op: 'update', id, strength: -1, information_extracted: 1, enabled: false })
  expect((await edit.apply()).summary.vibes[0]).toMatchObject({ strength: -1, informationExtracted: 1, enabled: false })
  expect((await (await plan({ op: 'remove', id })).apply()).summary.vibes).toEqual([])
})

it('keeps size unless resize is true and rejects invalid base parameters and stale previews', async () => {
  const { width, height } = settings().gen
  const { summary } = await (await plan(base)).apply()
  expect(fetchFile.mock.calls[0][0]).toBe('/api/agent/file?path=D%3A%2Ftest%20image.webp')
  expect(settings().gen).toMatchObject({ width, height })
  const id = summary.baseImage!.id
  for (const fields of [{ strength: 1 }, { noise: -0.1 }, { noise: 1 }, { enabled: true }])
    await expect(plan({ op: 'update', id, ...fields })).rejects.toThrow()
  const stale = await plan({ op: 'remove', id })
  await (await plan({ ...base, resize: true }, { op: 'update', id, strength: 0.01, noise: 0.99 })).apply()
  expect(settings().gen).toMatchObject({ width: 1024, height: 512, strength: 0.01, noise: 0.99 })
  await expect(stale.apply()).rejects.toThrow(/changed/)
  const edit = await plan({ op: 'remove', id })
  expect((await edit.apply()).summary.baseImage).toBeNull()
})

it('protects precise references and rejects ambiguous sources and missing files', async () => {
  store.getState().updateSettings({ characterRefs: [{ image: 'precise', width: 1, height: 1, description: 'style', enabled: false, strength: 1, fidelity: 1 }] })
  for (const op of ['update', 'remove'] as const) await expect(plan({ op, id: 'precise' })).rejects.toThrow(/read-only/)
  await expect(plan({ ...add, path: base.path })).rejects.toThrow(/exactly one/)
  fetchFile.mockResolvedValueOnce(new Response(null, { status: 404 }))
  await expect(plan(add)).rejects.toThrow(/404/)
  expect(assetStore.set).not.toHaveBeenCalled()
})

it('previews bundled encodings at zero cost and locks their information level', async () => {
  const vibe = { identifier: 'novelai-vibe-transfer', type: 'encoding', encodings: { 'v4-5full': { unknown: { encoding: 'YQ==' } } } }
  fetchFile.mockResolvedValueOnce(Response.json({ identifier: 'novelai-vibe-transfer-bundle', vibes: [vibe] }))
  const p = await plan({ op: 'add_vibe', path: 'D:/refs.naiv4vibebundle' })
  expect(assetStore.set).not.toHaveBeenCalled()
  expect(p.summary.cost.encodeCount).toBe(0)
  expect((await p.apply()).summary.vibes[0]).toMatchObject({ encoded: true, encodedFor: 'v45-full' })
  await expect(plan({ op: 'update', id: p.changes[0].id, information_extracted: 0.4 })).rejects.toThrow(/encoding-only/)
})
