import { t as tr } from '@/i18n'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { ViewIcon, ViewOffIcon } from '@hugeicons/core-free-icons'
import { cn } from 'cn'
import { Icon } from '@/components/icon'
import { Page, Section, Row } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { TIER_NAME } from '@/lib/nai-api'
import { useNai, type TokenRejection } from '@/store/nai'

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

const KEPT = { unauthorized: 'settings.tokenKeptInvalid', network: 'settings.tokenKeptNetwork', server: 'settings.tokenKeptServer' } as const

function TokenRow() {
  useTranslation()
  const statusId = useId()
  const helpId = useId()
  const token = useNai((s) => s.token)
  const account = useNai((s) => s.account)
  const [draft, setDraft] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [verifying, setVerifying] = useState<string | null>(null)
  const [rejected, setRejected] = useState<{ value: string; error: TokenRejection } | null>(null)
  const checks = useRef(new Set<string>())
  // What the field shows now; a check that finishes after the user moved on does not replace the token.
  const shownRef = useRef('')
  const notify = (previous: string, value: string) => {
    if (!previous) return void toast.dismiss('nai-token-undo')
    toast(tr(value ? 'settings.naiTokenUpdated' : 'settings.naiTokenCleared'), {
      id: 'nai-token-undo',
      action: { label: tr('common.undo'), onClick: () => {
        if (useNai.getState().token === value) useNai.getState().setToken(previous)
      } },
    })
  }
  const commit = (v: string) => {
    const { token: previous, account, setToken, replaceToken } = useNai.getState()
    const value = v.trim()
    // A token that may still work is replaced only after NAI accepts the new one; empty or rejected ones change at once.
    const guarded = !!previous && !!value && value !== previous && !(account.status === 'error' && account.error === 'unauthorized')
    if (!guarded) {
      setDraft(null)
      setRejected(null)
      if (value === previous) return
      setToken(value)
      return notify(previous, value)
    }
    if (checks.current.has(value) || rejected?.value === value) return
    checks.current.add(value)
    setVerifying(value)
    void replaceToken(value, () => shownRef.current === value).then((result) => {
      checks.current.delete(value)
      setVerifying((x) => (x === value ? null : x))
      if (result === 'stale') return
      if (result !== 'ok') return setRejected({ value, error: result })
      setRejected(null)
      setDraft((d) => (d === null || d.trim() === value ? null : d))
      notify(previous, value)
    })
  }
  useEffect(() => {
    if (draft === null) return
    const t = setTimeout(() => commit(draft), 600)
    return () => clearTimeout(t)
  }, [draft])
  const shownValue = (draft ?? token).trim()
  useEffect(() => {
    shownRef.current = shownValue
  }, [shownValue])
  const failed = rejected?.value === shownValue ? rejected.error : null
  const state = verifying === shownValue ? 'checking' : failed ? 'rejected' : account.status
  const hint =
    state === 'checking'
      ? tr('settings.checking')
      : failed
        ? tr(KEPT[failed])
        : account.status === 'none'
          ? tr('settings.tokenMissing')
          : account.status === 'ok'
            ? tr('settings.connectedAccount', { v0: TIER_NAME[account.account.tier] && account.account.active ? TIER_NAME[account.account.tier] : tr('settings.noSubscription'), v1: account.account.anlas.toLocaleString('en-US') })
            : account.status === 'error' && account.error === 'unauthorized'
              ? tr('settings.invalidToken')
              : account.status === 'error' && account.error === 'network'
                ? tr('settings.networkError')
                : tr('settings.cannotConnectNai')
  return (
    <div className="flex items-start gap-6 px-4 py-3 max-md:flex-col max-md:gap-2" data-jump-target>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-[13px] text-ink-1">{tr('common.naiToken')}</span>
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span id={statusId} role="status" aria-live="polite" className={cn('text-[12px]', state === 'error' || state === 'rejected' ? 'text-danger' : 'text-ink-2')} data-testid="token-status" data-state={state}>
            {hint}
          </span>
          <AnimatePresence initial={false}>
            {state === 'error' && account.status === 'error' && account.error === 'network' && (
              <motion.span className="flex" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                <Button variant="link" size="xs" className="h-auto p-0 text-[12px] text-ink-2 underline underline-offset-2" onClick={() => void useNai.getState().refresh()} data-testid="token-retry">
                  {tr('settings.retry')}
                </Button>
              </motion.span>
            )}
          </AnimatePresence>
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
