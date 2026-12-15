import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as pixels from '@/lib/inpaint-image'
import * as api from '@/lib/nai-api'
import { newMask } from '@/lib/nai-inpaint'
import * as tools from '@/lib/nai-tools'
import { genBusy, switchLibrary, useGen } from './gen'
import * as storage from './storage'
import { runAction } from './image-actions'
import { useNai } from './nai'
import { assetStore, imageStore, type GenImage } from './storage'
import { getDocStore } from './tabs'
import { useVersions } from './versions'

const tab = 'image-save-test'
const blob = new Blob(['pixels'], { type: 'image/png' })
const source = (): GenImage => ({
  id: 'source', tabId: tab, batch: 'batch', index: 0, createdAt: 0, seed: 1, model: 'nai-diffusion-4-5-full',
  width: 512, height: 512, mime: blob.type, size: blob.size, doc: getDocStore(tab).getState().doc,
})

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Unexpected network request')))
  useNai.setState({ token: 'test' })
  vi.spyOn(useNai.getState(), 'refresh').mockResolvedValue(undefined)
  vi.spyOn(imageStore, 'blob').mockResolvedValue(blob)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('retries the same seed after a preview-only stream or a failed save until a final image is stored', async () => {
  const id = 'fixed-seed-retry'
  getDocStore(id).getState().updateGen({ seed: 4021, nSamples: 1 })
  const send = vi.spyOn(api, 'generateStream')
    .mockImplementationOnce(async (_token, _body, h) => {
      h.intermediate(0, 6, new Uint8Array([1]))
      throw new Error('stream interrupted')
    })
    .mockImplementation(async (_token, _body, h) => h.final(0, new Uint8Array([2])))
  const save = vi.spyOn(imageStore, 'put').mockRejectedValueOnce(new Error('write failed')).mockResolvedValue(undefined)
  const generate = () => useGen.getState().generate(id)
  expect((await generate()).images).toHaveLength(0)
  expect(save).not.toHaveBeenCalled()
  await generate()
  expect(save).toHaveBeenCalledTimes(1)
  expect((await generate()).images).toHaveLength(1)
  expect((await generate()).error?.kind).toBe('unchanged')
  expect(send).toHaveBeenCalledTimes(3)
})

it.each(['ok', 'cancel'] as const)('asks again when a free manual generation becomes paid during history load (%s)', async (choice) => {
  const { requestGenerate } = await import('@/components/gen/gen-request')
  const { closeConfirm, useConfirm } = await import('./confirm')
  const id = 'manual-price-' + choice
  const free = api.parseSubscription({ active: true, tier: 3, usage: { percent: 50 } })
  const paid = { ...free, usage: { ...free.usage!, isNegative: true } }
  getDocStore(id).getState().updateGen({ steps: 28, nSamples: 1, width: 832, height: 1216 })
  useNai.setState({ confirmSpend: true, account: { status: 'ok', account: free } })
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  const load = useGen.getState().load
  useGen.setState({ load: async () => { useNai.setState({ account: { status: 'ok', account: paid } }) } })
  try {
    await requestGenerate(id)
    await vi.waitFor(() => expect(useConfirm.getState().ask?.price).toBe(30))
    expect(send).not.toHaveBeenCalled()
    expect(useGen.getState().running).toBeNull()
    closeConfirm(choice)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(send).toHaveBeenCalledTimes(choice === 'ok' ? 1 : 0)
  } finally {
    closeConfirm('cancel')
    useGen.setState({ load })
  }
})

it('rechecks the same account after history loads before sending a capped request', async () => {
  const id = 'budget-history'
  const free = api.parseSubscription({ active: true, tier: 3, usage: { percent: 50 } })
  const paid = { ...free, usage: { ...free.usage!, isNegative: true } }
  const store = getDocStore(id)
  store.getState().updateGen({ steps: 28, nSamples: 1, width: 832, height: 1216 })
  useNai.setState({ account: { status: 'ok', account: free } })
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  const load = useGen.getState().load
  useGen.setState({ load: async () => { useNai.setState({ account: { status: 'ok', account: paid } }) } })
  try {
    expect(api.genPrice(store.getState().doc.settings, free, new Set()).parts.total).toBe(0)
    const result = await useGen.getState().generate(id, undefined, 0)
    expect(result.error).toMatchObject({ kind: 'over_budget', quote: { parts: { total: 30 } } })
    expect(send).not.toHaveBeenCalled()
    expect(useGen.getState().running).toBeNull()
    await useGen.getState().generate(id, undefined, 30)
    expect(send).toHaveBeenCalledOnce()
  } finally {
    useGen.setState({ load })
  }
})

it.each(['before encode', 'after encode'])('checks the full call budget when pricing changes %s', async (when) => {
  const id = 'budget-vibe-' + when
  const free = api.parseSubscription({ active: true, tier: 3 })
  const setPaid = () => useNai.setState({ account: { status: 'ok', account: { ...free, tier: 1 } } })
  useNai.setState({ account: { status: 'ok', account: free } })
  const store = getDocStore(id)
  store.getState().updateSettings({ model: 'v45-full', vibes: [{ image: id, enabled: true, width: 64, height: 64, strength: 0.6, informationExtracted: 0.7 }] })
  const settings = store.getState().doc.settings
  const paidTotal = api.genPrice(settings, { ...free, tier: 1 }, new Set()).parts.total
  vi.spyOn(assetStore, 'keys').mockResolvedValue([])
  vi.spyOn(assetStore, 'get').mockImplementation(async () => {
    if (when === 'before encode') setPaid()
    return blob
  })
  vi.spyOn(assetStore, 'set').mockResolvedValue(undefined)
  const encode = vi.fn(async () => { setPaid(); return new Response(blob) })
  vi.stubGlobal('fetch', encode)
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  const result = await useGen.getState().generate(id, undefined, paidTotal - 1)
  expect(result.error).toMatchObject({ kind: 'over_budget', encodingSpent: when === 'before encode' ? 0 : 2 })
  expect(encode).toHaveBeenCalledTimes(when === 'before encode' ? 0 : 1)
  expect(send).not.toHaveBeenCalled()
})

it.each(['source', 'mask'])('sends no paid requests when the inpaint %s cannot be prepared', async (failure) => {
  const id = 'inpaint-preflight-' + failure
  getDocStore(id).getState().updateSettings({ model: 'v45-full', vibes: [{ image: id, enabled: true, width: 64, height: 64, strength: 0.6, informationExtracted: 0.7 }] })
  if (failure === 'source') vi.mocked(imageStore.blob).mockRejectedValue(new Error('missing source'))
  vi.spyOn(pixels, 'sourcePng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'maskPng').mockRejectedValue(new Error('invalid mask'))
  const send = vi.spyOn(api, 'generateStream')
  const result = await useGen.getState().generate(id, { source: source(), mask: newMask(512, 512), strength: 1, prefill: null })
  expect(result.error?.message).toContain(failure === 'source' ? 'missing source' : 'invalid mask')
  expect(fetch).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(useGen.getState().running).toBeNull()
})

it('inpaints without Vibe Transfer: nothing is encoded and no Vibe reaches the request', async () => {
  const id = 'inpaint-no-vibe'
  getDocStore(id).getState().updateSettings({ model: 'v45-full', vibes: [{ image: id, enabled: true, width: 64, height: 64, strength: 0.6, informationExtracted: 0.7 }] })
  vi.spyOn(pixels, 'sourcePng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'maskPng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'composite').mockResolvedValue(blob)
  vi.spyOn(imageStore, 'put').mockResolvedValue(undefined)
  const send = vi.spyOn(api, 'generateStream').mockImplementation(async (_token, _body, h) => h.final(0, new Uint8Array([0])))
  const result = await useGen.getState().generate(id, { source: source(), mask: newMask(512, 512), strength: 1, prefill: null })
  expect(result.error).toBeUndefined()
  expect(fetch).not.toHaveBeenCalled()
  const [, body, , , files] = send.mock.calls[0]
  expect(body.action).toBe('infill')
  expect(body.parameters).not.toHaveProperty('reference_image_multiple_cached')
  expect(Object.keys(files ?? {}).sort()).toEqual(['image', 'mask'])
})

it('keeps an inpaint result in its source version with its own prompt, recording no version', async () => {
  const id = 'inpaint-no-version'
  const store = getDocStore(id).getState()
  store.updateSettings({ model: 'v45-full' })
  const own = getDocStore(id).getState().doc
  useVersions.setState((s) => ({ byDoc: { ...s.byDoc, [id]: [] } }))
  vi.spyOn(pixels, 'sourcePng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'maskPng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'composite').mockResolvedValue(blob)
  vi.spyOn(imageStore, 'put').mockResolvedValue(undefined)
  vi.spyOn(api, 'generateStream').mockImplementation(async (_token, _body, h) => h.final(0, new Uint8Array([0])))
  const src = { ...source(), id: 'inpaint-source', tabId: id, versionId: 'ver-source', version: 3 }
  let versionAtStart: string | null | undefined
  const off = useGen.subscribe((s) => { if (s.running && versionAtStart === undefined) versionAtStart = s.running.versionId })
  const { images } = await useGen.getState().generate(id, { source: src, mask: newMask(512, 512), strength: 1, prefill: null }).finally(off)
  expect(useVersions.getState().byDoc[id]).toEqual([])
  expect(versionAtStart).toBe('ver-source')
  expect(images[0]).toMatchObject({ versionId: 'ver-source', version: 3, label: 'inpaint', sourceId: 'inpaint-source' })
  expect(images[0].doc).toEqual(own)
})

it.each([false, true])('keeps running until the surviving inpaint is stored (stream error: %s)', async (streamError) => {
  const doc = getDocStore(tab).getState()
  doc.updateSettings({ model: 'v45-full' })
  doc.updateGen({ nSamples: 2 })
  vi.spyOn(pixels, 'sourcePng').mockResolvedValue(blob)
  vi.spyOn(pixels, 'maskPng').mockResolvedValue(blob)
  let release!: (image: Blob) => void
  const slow = new Promise<Blob>((resolve) => { release = resolve })
  const composite = vi.spyOn(pixels, 'composite').mockRejectedValueOnce(new Error('bad pixels')).mockReturnValueOnce(slow)
  vi.spyOn(api, 'generateStream').mockImplementation(async (_token, _body, h) => {
    h.final(0, new Uint8Array([0]))
    h.final(1, new Uint8Array([1]))
    // Keep the stream open past the first rejection so Vitest also detects unhandled promises.
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (streamError) throw new Error('stream interrupted')
  })
  const order: string[] = []
  vi.spyOn(imageStore, 'put').mockImplementation(async () => { order.push('put') })
  const off = useGen.subscribe((s, p) => { if (p.running && !s.running) order.push('unlock') })
  const pending = useGen.getState().generate(tab, { source: source(), mask: newMask(512, 512), strength: 1, prefill: null })
  try {
    await vi.waitFor(() => expect(composite).toHaveBeenCalledTimes(2))
    expect(useGen.getState().running).toBeTruthy()
  } finally {
    release(blob)
    await pending.finally(off)
  }
  const { images, error } = await pending
  expect(order).toEqual(['put', 'unlock'])
  expect(images.map((img) => img.index)).toEqual([1])
  expect(error?.message).toContain(streamError ? 'stream interrupted' : 'image 1: bad pixels')
})

it('uses the confirmed Enhance steps after loading the source image', async () => {
  const doc = getDocStore(tab).getState()
  doc.updateGen({ steps: 23 })
  vi.spyOn(tools, 'toPng').mockResolvedValue(blob)
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  const pending = runAction(tab, tab, source(), 'enhance')
  doc.updateGen({ steps: 28 })
  await pending
  expect(send).toHaveBeenCalledOnce()
  expect(send.mock.calls[0][1].parameters.steps).toBe(23)
})

it.each([true, false])('reserves generation through a library switch (success: %s)', async (success) => {
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  const change = vi.spyOn(storage, 'changeLibraryDir')
  let release!: () => void
  let respond!: (value: Awaited<ReturnType<typeof storage.changeLibraryDir>>) => void
  change.mockReturnValue(new Promise((resolve) => { respond = resolve }))
  const load = useGen.getState().load
  useGen.setState({ load: () => new Promise<void>((resolve) => { release = resolve }) })
  try {
    const pending = useGen.getState().generate(tab)
    const switching = switchLibrary('new')
    release()
    expect((await pending).error?.kind).toBe('generating')
    expect((await useGen.getState().generate(tab)).error?.kind).toBe('generating')
    await runAction(tab, tab, source(), 'enhance')
    expect(imageStore.blob).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(await switchLibrary('other')).toHaveProperty('error')
    expect(change).toHaveBeenCalledOnce()
    respond(success ? { dir: 'new' } : { error: 'locked' })
    await switching
    expect(genBusy(useGen.getState())).toBe(success)
  } finally {
    useGen.setState({ load, switchingLibrary: false })
  }
})

it('rejects a generation still loading history and an image action when closing starts', async () => {
  const send = vi.spyOn(api, 'generateStream').mockResolvedValue(undefined)
  let release!: () => void
  const load = useGen.getState().load
  useGen.setState({ load: () => new Promise<void>((resolve) => { release = resolve }) })
  const pending = useGen.getState().generate(tab)
  useGen.setState({ closing: true, load })
  try {
    release()
    expect((await pending).error?.kind).toBe('generating')
    await runAction(tab, tab, source(), 'enhance')
    expect(imageStore.blob).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  } finally {
    useGen.setState({ closing: false })
  }
})
