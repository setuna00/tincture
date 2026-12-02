import { afterEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { t } from '@/i18n'
import { buildGenerateRequest, genPrice, parseSubscription, SUBSCRIPTION_URL } from '@/lib/nai-api'
import { closeConfirm, useConfirm } from '@/store/confirm'
import { useGen, withStoredRefs } from '@/store/gen'
import { accountOf, useNai } from '@/store/nai'
import { useVibeCodes, vibeCodeKey } from '@/store/ref-images'
import { assetStore } from '@/store/storage'
import { getDocStore } from '@/store/tabs'
import { askAgentGenerate, requestGenerate } from './gen-request'

const opus = { active: true, tier: 3, usage: { percent: 50 } }
const account = parseSubscription(opus)

afterEach(() => {
  closeConfirm('cancel')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('quotes a paid price after the token changes until the new subscription is verified', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(opus)))
  const generate = vi.spyOn(useGen.getState(), 'generate').mockResolvedValue({ images: [] })
  useNai.setState({ token: 'old', account: { status: 'ok', account } })
  useNai.getState().setToken('new')
  const checking = useNai.getState().account
  expect(checking.status).toBe('checking')
  expect(accountOf(checking)).toBeNull()
  const pending = requestGenerate('account-price', false)
  expect(useConfirm.getState().ask?.price).toBeGreaterThan(0)
  expect(generate).not.toHaveBeenCalled()
  closeConfirm('cancel')
  await pending
  await vi.waitFor(() => expect(useNai.getState().account.status).toBe('ok'))
  await requestGenerate('account-price', false)
  expect(generate).toHaveBeenCalledOnce()
})

it('keeps the same token\'s free tier during a routine refresh (no extra confirm after each generation)', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(opus)))
  const generate = vi.spyOn(useGen.getState(), 'generate').mockResolvedValue({ images: [] })
  useNai.setState({ token: 'same', account: { status: 'ok', account } })
  void useNai.getState().refresh()
  expect(useNai.getState().account.status).toBe('checking')
  await requestGenerate('account-price', false)
  expect(useConfirm.getState().ask).toBeFalsy()
  expect(generate).toHaveBeenCalledOnce()
})

it.each(['manual', 'agent'])('requires another confirmation only for a higher dialog price (%s)', async (source) => {
  const tab = `requote-${source}`
  const doc = getDocStore(tab).getState()
  const generate = vi.spyOn(useGen.getState(), 'generate').mockResolvedValue({ images: [] })
  useNai.setState({ token: 'test', confirmSpend: true, account: { status: 'ok', account } })
  doc.updateGen({ steps: 20, nSamples: 2 })
  const pending = source === 'manual' ? requestGenerate(tab, false) : askAgentGenerate(tab, false)
  const first = useConfirm.getState().ask!.price!
  expect(first).toBeGreaterThan(0)
  doc.updateGen({ steps: 50 })
  closeConfirm('ok')
  await vi.waitFor(() => expect(useConfirm.getState().ask?.price).toBeGreaterThan(first))
  expect(generate).not.toHaveBeenCalled()
  useNai.setState({ account: { status: 'checking', account } })
  closeConfirm('ok')
  expect(await pending).toBe(source === 'manual' ? undefined : 'run')
  expect(useConfirm.getState().ask).toBeNull()
  expect(generate).toHaveBeenCalledTimes(source === 'manual' ? 1 : 0)
})

it('accepts a lower price or a previously unavailable quote on the first click', async () => {
  const tab = 'agent-price'
  const doc = getDocStore(tab).getState()
  useNai.setState({ account: { status: 'ok', account } })
  for (const width of [832, 4096]) {
    doc.updateGen({ steps: 50, width, height: width })
    const opening = genPrice(getDocStore(tab).getState().doc.settings, account, new Set()).parts.total
    const pending = askAgentGenerate(tab, false)
    doc.updateGen({ steps: 35, width: 832, height: 832 })
    const latest = genPrice(getDocStore(tab).getState().doc.settings, account, new Set()).parts.total
    expect(latest).toBeGreaterThan(0)
    if (width === 832) expect(opening).toBeGreaterThan(latest)
    else expect(opening).toBeLessThan(0)
    closeConfirm('ok')
    expect(await pending).toBe('run')
    expect(useConfirm.getState().ask).toBeNull()
  }
})

it('sends no encoding or generation request when the second uncached Vibe original is missing', async () => {
  const tab = 'missing-vibe-original'
  const vibes = ['available-original', 'missing-original'].map((image) => ({
    image, width: 512, height: 512, strength: 0.6, informationExtracted: 0.7, enabled: true,
  }))
  const fetch = vi.fn(async (url: string) => url === SUBSCRIPTION_URL ? Response.json(opus) : new Response('encoded'))
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(assetStore, 'keys').mockResolvedValue([])
  vi.spyOn(assetStore, 'get').mockImplementation(async (key) => key === 'ref-img:available-original' ? new Blob(['original']) : undefined)
  vi.spyOn(assetStore, 'set').mockResolvedValue(undefined)
  useNai.setState({ token: 'test', account: { status: 'ok', account } })
  getDocStore(tab).getState().updateSettings({ model: 'v45-full', vibes })
  const result = await useGen.getState().generate(tab)
  expect(result).toMatchObject({ images: [], error: { kind: 'reference', message: 'missing' } })
  expect(fetch.mock.calls.filter(([url]) => url !== SUBSCRIPTION_URL)).toEqual([])
})

it('uses a cached Vibe without reading its original or requesting another encoding', async () => {
  const image = 'cached-no-original'
  const vibe = { image, width: 512, height: 512, strength: 0.6, informationExtracted: 0.7, enabled: true }
  const store = getDocStore(image)
  store.getState().updateSettings({ model: 'v45-full', vibes: [vibe] })
  const { doc } = store.getState()
  const body = buildGenerateRequest(doc, { seed: 1, nSamples: 1, straightAlpha: true })
  const key = vibeCodeKey(image, body.model, vibe.informationExtracted)
  useVibeCodes.setState({ have: new Set([key]) })
  vi.spyOn(assetStore, 'keys').mockResolvedValue([`vibe-enc:${key}`])
  const read = vi.spyOn(assetStore, 'get').mockImplementation(async (k) => k === `vibe-enc:${key}` ? new Blob(['cached']) : undefined)
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const { files } = await withStoredRefs('test', body, doc.settings)
  expect(await files.ref_multiple_0.text()).toBe('cached')
  expect(read).not.toHaveBeenCalledWith(`ref-img:${image}`)
  expect(fetch).not.toHaveBeenCalled()
})

it.each([false, true])('checks indexed Vibes before charging and requotes on retry (uncached Vibe first: %s)', async (mixed) => {
  const tab = 'vibe-price'
  const images = mixed ? ['uncached', 'unreadable'] : ['unreadable']
  const vibes = images.map((image) => ({ image, width: 512, height: 512, strength: 0.6, informationExtracted: 0.7, enabled: true }))
  const key = vibeCodeKey('unreadable', 'nai-diffusion-4-5-full', 0.7)
  useVibeCodes.setState({ have: new Set([key]) })
  vi.spyOn(assetStore, 'keys').mockResolvedValue([])
  vi.spyOn(assetStore, 'get').mockImplementation(async (k) => k.startsWith('ref-img:') ? new Blob(['image']) : undefined)
  const fetch = vi.fn(async (url: string) => url === SUBSCRIPTION_URL ? Response.json(opus) : new Response(null, { status: 400 }))
  vi.stubGlobal('fetch', fetch)
  const error = vi.spyOn(toast, 'error')
  useNai.setState({ token: 'test', account: { status: 'ok', account } })
  const doc = getDocStore(tab)
  doc.getState().updateSettings({ model: 'v45-full', vibes })
  expect(genPrice(doc.getState().doc.settings, account, useVibeCodes.getState().have).parts.encode).toBe(mixed ? 2 : 0)

  // Hold an earlier click in the history load until the next click detects the unreadable encoding.
  let resume!: () => void
  const loading = new Promise<void>((resolve) => { resume = resolve })
  const load = useGen.getState().load
  useGen.setState({ load: () => loading })
  const earlier = useGen.getState().generate(tab)
  useGen.setState({ load })
  const result = await useGen.getState().generate(tab)
  expect(result).toMatchObject({ images: [], error: { kind: 'reference' } })
  expect(error).toHaveBeenCalledWith(t('gen.errors.cannotReadVibeCode'))
  expect(useGen.getState().running).toBeNull()
  expect(useVibeCodes.getState().have.has(key)).toBe(false)
  resume()
  expect((await earlier).error?.kind).toBe('reference')
  expect(useGen.getState().running).toBeNull()
  await vi.waitFor(() => expect(useNai.getState().account.status).toBe('ok'))
  const retry = requestGenerate(tab, false)
  expect(useConfirm.getState().ask?.price).toBe(2 * vibes.length)
  closeConfirm('cancel')
  await retry
  expect(fetch.mock.calls.filter(([url]) => url !== SUBSCRIPTION_URL)).toEqual([])
})
