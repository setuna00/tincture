import { t as tr } from '@/i18n'
import { create } from 'zustand'
import { genPrice, maxSamplesForSize } from '@/lib/nai-api'
import { inpaintPrice, inpaintSize } from '@/lib/nai-inpaint'
import { confirmSpend } from '@/store/confirm'
import { docIdOf } from '@/store/doc'
import { useMarks } from '@/store/gallery-marks'
import { genBusy, useGen, type GenImage } from '@/store/gen'
import { maskOf, runInpaint, useInpaint } from '@/store/inpaint'
import { pricingAccount, useNai } from '@/store/nai'
import { usePrefs } from '@/store/prefs'
import { useVibeCodes } from '@/store/ref-images'
import { getDocStore } from '@/store/tabs'

export type GenAnswer = 'run' | 'cancel' | 'busy'
type GenQuote = ReturnType<typeof genPrice>

const currentQuote = (tabId: string) =>
  genPrice(getDocStore(tabId).getState().doc.settings, pricingAccount(useNai.getState()), useVibeCodes.getState().have)
export const priceIncreased = (shown: number, current: number) => shown >= 0 && current > shown

export interface InpaintQuote {
  n: number
  price: number
}

/** inpaint: the footer confirm is for another roll of the inpaint state, priced when it opened. */
export const useGenConfirm = create<{ tabId: string | null; back: HTMLElement | null; quote: GenQuote | null; inpaint?: InpaintQuote; agent?: (answer: GenAnswer) => void }>(() => ({ tabId: null, back: null, quote: null }))

export function closeGenConfirm(answer: GenAnswer = 'cancel') {
  const { agent } = useGenConfirm.getState()
  useGenConfirm.setState({ tabId: null, back: null, quote: null, inpaint: undefined, agent: undefined })
  agent?.(answer)
}

/** The source of the inpaint state of the document in this tab; the footer and Ctrl+Enter then roll it again. */
export function inpaintTarget(tabId: string): { docId: string; source: GenImage } | null {
  const docId = docIdOf(getDocStore(tabId).getState().doc, tabId)
  const source = useInpaint.getState().active[docId]
  if (!source || source.id in useMarks.getState().trash || !useGen.getState().history[docId]?.some((x) => x.id === source.id)) return null
  return { docId, source }
}

export function inpaintQuote(tabId: string, source: GenImage): InpaintQuote {
  const settings = getDocStore(tabId).getState().doc.settings
  const size = inpaintSize(source.width, source.height)
  const n = Math.min(settings.gen.nSamples ?? 1, maxSamplesForSize(size.width, size.height))
  return { n, price: inpaintPrice(settings, size, n, useInpaint.getState().strength, pricingAccount(useNai.getState())) }
}

export function inpaintDesc(source: GenImage, n: number) {
  return tr('gen.inpaint.description', { v0: maskOf(source.id)?.prefill ? tr('gen.inpaint.preserveOpaque') : '', v1: n > 1 ? tr('gen.actions.countSuffix', { v0: n }) : '' })
}

export function acceptGenConfirm(tabId: string, shown: number) {
  const state = useGenConfirm.getState()
  if (state.tabId !== tabId) return
  if (state.inpaint) {
    const target = inpaintTarget(tabId)
    if (!target) return closeGenConfirm()
    const current = inpaintQuote(tabId, target.source)
    if (priceIncreased(shown, current.price)) {
      useGenConfirm.setState({ inpaint: current })
      return
    }
    closeGenConfirm('run')
    void runInpaint(tabId, target.docId)
    return
  }
  const current = currentQuote(tabId)
  if (priceIncreased(shown, current.parts.total)) {
    useGenConfirm.setState({ quote: current })
    return
  }
  closeGenConfirm('run')
  if (!state.agent) void useGen.getState().generate(tabId)
}

export function genDesc(n: number, encodeCount = 0) {
  const description = tr('gen.page.description', { count: n, v0: n > 1 ? tr('gen.page.countSuffix', { v0: n }) : '' })
  return encodeCount > 0 ? `${description}\n${tr('gen.price.includesEncoding', { count: encodeCount })}` : description
}
export const agentGenTitle = () => tr('gen.page.agentTitle')

let agentDialog: ReturnType<typeof confirmSpend> | null = null

async function confirmGenDialog(tabId: string, quote: GenQuote, agent: boolean): Promise<GenAnswer> {
  for (;;) {
    const dialog = confirmSpend({
      title: agent ? agentGenTitle() : tr('settings.generate'),
      body: genDesc(quote.n, agent ? quote.parts.encodeCount : 0),
      action: tr('settings.generate'),
      price: Math.max(0, quote.parts.total),
      focusContent: agent,
    })
    if (agent) agentDialog = dialog
    const ok = await dialog.ok
    if (agentDialog === dialog) agentDialog = null
    if (!ok) return 'cancel'
    if (agent && genBusy(useGen.getState())) return 'busy'
    const current = currentQuote(tabId)
    if (!priceIncreased(quote.parts.total, current.parts.total)) return 'run'
    quote = current
  }
}

async function confirmInpaintDialog(tabId: string, source: GenImage, quote: InpaintQuote): Promise<boolean> {
  for (;;) {
    const ok = await confirmSpend({ title: tr('gen.actions.inpaint'), body: inpaintDesc(source, quote.n), action: tr('gen.actions.inpaint'), price: Math.max(0, quote.price) }).ok
    if (!ok) return false
    const current = inpaintQuote(tabId, source)
    if (!priceIncreased(quote.price, current.price)) return true
    quote = current
  }
}

/** Another roll of the inpaint state: the same confirm rules as Generate. */
async function requestInpaint(tabId: string, docId: string, source: GenImage, shown: boolean) {
  const run = () => void runInpaint(tabId, docId)
  if (!useNai.getState().confirmSpend || genBusy(useGen.getState())) return run()
  const quote = inpaintQuote(tabId, source)
  // Zero means free; negative prices mean unavailable or unknown. generate() must validate those cases.
  if (quote.price <= 0) return run()
  if (!shown) {
    if (await confirmInpaintDialog(tabId, source, quote)) run()
    return
  }
  const el = document.activeElement
  usePrefs.getState().set({ rightTab: 'gen', exportOpen: true })
  useGenConfirm.setState({ tabId, quote: null, inpaint: quote, back: el instanceof HTMLElement && el !== document.body ? el : null })
}

export async function requestGenerate(tabId: string, shown = true) {
  const target = inpaintTarget(tabId)
  if (target) return requestInpaint(tabId, target.docId, target.source, shown)
  const run = () => void useGen.getState().generate(tabId)
  const nai = useNai.getState()
  if (!nai.confirmSpend || genBusy(useGen.getState())) return run()
  const quote = currentQuote(tabId)
  // Zero means free; negative prices mean unavailable or unknown. generate() must validate those cases.
  if (quote.parts.total <= 0) return run()
  if (!shown) {
    if (await confirmGenDialog(tabId, quote, false) === 'run') run()
    return
  }
  const el = document.activeElement
  usePrefs.getState().set({ rightTab: 'gen', exportOpen: true })
  useGenConfirm.setState({ tabId, quote, back: el instanceof HTMLElement && el !== document.body ? el : null })
}

export async function askAgentGenerate(tabId: string, shown: boolean): Promise<GenAnswer> {
  const quote = currentQuote(tabId)
  if (!shown) return confirmGenDialog(tabId, quote, true)
  return new Promise((resolve) => useGenConfirm.setState({ tabId, quote, inpaint: undefined, back: null, agent: resolve }))
}

export function dropAgentGenerate() {
  if (useGenConfirm.getState().agent) return closeGenConfirm('cancel')
  agentDialog?.close()
}
