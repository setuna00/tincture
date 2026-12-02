import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useState } from 'react'
import type { genPrice } from '@/lib/nai-api'
import { acceptGenConfirm, agentGenTitle, closeGenConfirm, genDesc, priceIncreased, useGenConfirm } from './gen-request'
import { PriceParts } from './price-parts'
import { SpendConfirm } from './spend-confirm'

export function GenConfirm({ tabId, ...live }: { tabId: string } & ReturnType<typeof genPrice>) {
  useTranslation()
  const agent = useGenConfirm((s) => !!s.agent)
  const back = useGenConfirm((s) => s.back)
  const quote = useGenConfirm((s) => s.quote)
  const { n, parts } = quote && priceIncreased(quote.parts.total, live.parts.total) ? quote : live
  return (
    <SpendConfirm
      title={<GenTitle />}
      desc={<span className="whitespace-pre-line">{genDesc(n, agent ? parts.encodeCount : 0)}</span>}
      label={tr('settings.generate')}
      price={parts.total}
      runTip={parts.total !== parts.gen ? <PriceParts parts={parts} /> : null}
      onRun={() => acceptGenConfirm(tabId, parts.total)}
      onCancel={() => closeGenConfirm()}
      refocus={back}
      focusContent={agent}
      align="end"
      ids={{ box: 'gen-confirm', cancel: 'gen-confirm-cancel', run: 'gen-confirm-run', price: 'gen-confirm-price' }}
      data={{ 'data-agent': agent ? '' : undefined }}
    />
  )
}

function GenTitle() {
  useTranslation()
  const [agent] = useState(() => !!useGenConfirm.getState().agent)
  return agent ? agentGenTitle() : tr('settings.generate')
}
