import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { hasOpus, usageImages, usageIsLow, usagePercent, usagePurchased, usageRefillPerDay, type OpusUsage } from '@/lib/nai-api'
import { accountOf, useNai } from '@/store/nai'

const fmt = (n: number) => n.toLocaleString('en-US')

export function AccountStatus() {
  useTranslation()
  const state = useNai((s) => s.account)
  const always = useNai((s) => s.alwaysShowOpus)
  const a = accountOf(state)
  if (state.status === 'none') return null
  if (!a)
    return state.status === 'error' ? (
      <span className="font-sans text-[11px]" data-testid="account-status" data-state="error">
        {state.error === 'unauthorized' ? tr('gen.account.invalidToken') : tr('settings.cannotConnectNai')}
      </span>
    ) : null
  const usage = hasOpus(a) && a.usage && (always || usageIsLow(a.usage)) ? a.usage : null
  const text = (
    <span className="tabular-nums" data-testid="account-status" data-state={state.status}>
      {usage && (
        <>
          {tr('gen.account.quota')} <span data-testid="opus-percent">{fmt(usagePercent(usage))}%</span>
          {' · '}
        </>
      )}
      <span data-testid="anlas">{fmt(a.anlas)}</span> Anlas
    </span>
  )
  if (!usage) return text
  return (
    <Tooltip>
      <TooltipTrigger asChild>{text}</TooltipTrigger>
      <TooltipContent side="top" align="end" className="flex flex-col gap-0.5 font-sans" data-testid="opus-detail">
        <OpusDetail u={usage} />
      </TooltipContent>
    </Tooltip>
  )
}

function OpusDetail({ u }: { u: OpusUsage }) {
  useTranslation()
  const p = usagePercent(u)
  const extra = usagePurchased(u)
  const rate = usageRefillPerDay(u)
  return (
    <>
      <span>
        {tr('gen.account.remaining', { percent: fmt(p), extra: extra > 0 ? tr('gen.account.extra', { percent: fmt(extra) }) : '', count: usageImages(p + extra), countText: fmt(usageImages(p + extra)) })}
      </span>
      {u.percent > 100 ? <span>{tr('gen.account.noRefill')}</span> : rate > 0 && <span>{tr('gen.account.refill', { percent: fmt(rate), count: usageImages(rate), countText: fmt(usageImages(rate)) })}</span>}
      {p <= 0 && extra <= 0 && <span>{tr('gen.account.empty')}</span>}
    </>
  )
}
