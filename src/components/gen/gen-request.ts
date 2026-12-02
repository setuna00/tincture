import { t as tr } from '@/i18n'
import { create } from 'zustand'
import { genPrice } from '@/lib/nai-api'
import { confirmSpend } from '@/store/confirm'
import { genBusy, useGen } from '@/store/gen'
import { pricingAccount, useNai } from '@/store/nai'
import { usePrefs } from '@/store/prefs'
import { useVibeCodes } from '@/store/ref-images'
import { getDocStore } from '@/store/tabs'

export type GenAnswer = 'run' | 'cancel' | 'busy'
type GenQuote = ReturnType<typeof genPrice>

const currentQuote = (tabId: string) =>
  genPrice(getDocStore(tabId).getState().doc.settings, pricingAccount(useNai.getState()), useVibeCodes.getState().have)
export const priceIncreased = (shown: number, current: number) => shown >= 0 && current > shown

export const useGenConfirm = create<{ tabId: string | null; back: HTMLElement | null; quote: GenQuote | null; agent?: (answer: GenAnswer) => void }>(() => ({ tabId: null, back: null, quote: null }))

export function closeGenConfirm(answer: GenAnswer = 'cancel') {
  const { agent } = useGenConfirm.getState()
  useGenConfirm.setState({ tabId: null, back: null, quote: null, agent: undefined })
  agent?.(answer)
}

export function acceptGenConfirm(tabId: string, shown: number) {
  const state = useGenConfirm.getState()
  if (state.tabId !== tabId) return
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

export async function requestGenerate(tabId: string, shown = true) {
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
  return new Promise((resolve) => useGenConfirm.setState({ tabId, quote, back: null, agent: resolve }))
}

export function dropAgentGenerate() {
  if (useGenConfirm.getState().agent) return closeGenConfirm('cancel')
  agentDialog?.close()
}
