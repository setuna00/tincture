import { t as tr } from '@/i18n'
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ViewIcon, ViewOffIcon } from '@hugeicons/core-free-icons'
import { cn } from 'cn'
import { Icon } from '@/components/icon'
import { Page, Section, Row } from '@/components/settings/kit'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { TIER_NAME } from '@/lib/nai-api'
import { useNai } from '@/store/nai'

export function AccountSettings() {
  useTranslation()
  const nai = useNai()
  return (
    <Page title={tr('settings.account')} sub={tr('settings.accountHint')}>
      <Section>
        <TokenRow />
        <Row label={tr('settings.alwaysShowOpus')} hint={nai.alwaysShowOpus ? tr('settings.opusAlwaysHint') : tr('settings.opusLowHint')} note={tr('settings.opusOnly')}>
          {({ describedBy }) => (
            <Switch aria-describedby={describedBy} checked={nai.alwaysShowOpus} onCheckedChange={(v) => nai.set({ alwaysShowOpus: v })} aria-label={tr('settings.alwaysShowOpus')} data-testid="set-always-opus" />
          )}
        </Row>
      </Section>
    </Page>
  )
}

function TokenRow() {
  useTranslation()
  const statusId = useId()
  const helpId = useId()
  const token = useNai((s) => s.token)
  const account = useNai((s) => s.account)
  const [draft, setDraft] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const commit = (v: string) => {
    setDraft(null)
    const { token: previous, setToken } = useNai.getState()
    const value = v.trim()
    if (value === previous) return
    setToken(value)
    if (!previous) return void toast.dismiss('nai-token-undo')
    toast(tr(value ? 'settings.naiTokenUpdated' : 'settings.naiTokenCleared'), {
      id: 'nai-token-undo',
      action: { label: tr('common.undo'), onClick: () => {
        if (useNai.getState().token === value) setToken(previous)
      } },
    })
  }
  useEffect(() => {
    if (draft === null) return
    const t = setTimeout(() => commit(draft), 600)
    return () => clearTimeout(t)
  }, [draft])
  const hint =
    account.status === 'none'
      ? tr('settings.tokenMissing')
      : account.status === 'checking'
        ? tr('settings.checking')
        : account.status === 'ok'
          ? tr('settings.connectedAccount', { v0: TIER_NAME[account.account.tier] && account.account.active ? TIER_NAME[account.account.tier] : tr('settings.noSubscription'), v1: account.account.anlas.toLocaleString('en-US') })
          : account.error === 'unauthorized'
            ? tr('settings.invalidToken')
            : account.error === 'network'
              ? tr('settings.networkError')
              : tr('settings.cannotConnectNai')
  return (
    <div className="flex items-start gap-6 px-4 py-3 max-md:flex-col max-md:gap-2" data-jump-target>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[13px] text-ink-1">{tr('common.naiToken')}</span>
        <span id={statusId} role="status" aria-live="polite" className={cn('text-[12px]', account.status === 'error' ? 'text-danger' : 'text-ink-2')} data-testid="token-status" data-state={account.status}>
          {hint}
        </span>
        <span id={helpId} className="text-[12px] text-ink-2">{tr('settings.tokenHelp')}</span>
      </div>
      <InputGroup className="w-72 shrink-0">
        <InputGroupInput
          type={shown ? 'text' : 'password'}
          className="font-mono text-[12px]"
          value={draft ?? token}
          placeholder="pst-…"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft !== null && commit(draft)}
          onKeyDown={(e) => e.key === 'Enter' && draft !== null && commit(draft)}
          aria-label="Persistent API Token"
          aria-describedby={`${statusId} ${helpId}`}
          data-testid="set-token"
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-xs" className="text-ink-2" onClick={() => setShown((v) => !v)} aria-label={shown ? tr('settings.hideToken') : tr('settings.showToken')} data-testid="token-toggle">
            <Icon icon={shown ? ViewOffIcon : ViewIcon} size={16} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}
