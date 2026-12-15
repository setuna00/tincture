import { PresenceDiv } from '@/components/presence-div'
import { writeClipboardText } from '@/lib/clipboard'
import { AnimatePresence } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { i18n, t as tr } from '@/i18n'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AiChat02Icon, ArrowDown02Icon, ArrowLeft01Icon, ArrowRight01Icon, CheckListIcon, Copy01Icon, PencilEdit01Icon, RepeatIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { Tint } from '@/components/ai-import'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { altOf, altText, canUndoCard, proseOf, usersByReply, type ChatAction, type ChatAiMsg, type ChatAlt, type ChatConv, type ChatMsg, type ChatUserMsg } from '@/lib/ai-chat'
import type { AiChange } from '@/lib/ai-doc'
import { chipLiteral, formatWeight } from '@/lib/nai'
import { cn } from '@/lib/utils'
import { openSettings } from '@/lib/settings-nav'
import {
  applyCard,
  cardPlan,
  isCardEdit,
  isCardResult,
  openCardInTab,
  previewCard,
  regenChat,
  resendEdited,
  retryChat,
  setAlt,
  toggleCardExpanded,
  undoCard,
  useChat,
} from '@/store/chat'
import { useDoc, useHistory } from '@/store/context'
import { usePrefs } from '@/store/prefs'
import { EmptyActions } from './chat-actions'
import { ChatMd } from './chat-md'
import { grow, isSendKey } from './compose'
import { ProviderIcon } from './provider-icon'

const near = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 60
const EMPTY_MSGS: ChatMsg[] = []

export function ChatList({ docId, conv }: { docId: string; conv: ChatConv | null }) {
  useTranslation()
  const sending = useChat((s) => s.sending?.docId === docId && s.sending.convId === conv?.id)
  const busy = useChat((s) => !!s.sending)
  const wrap = useRef<HTMLDivElement>(null)
  const viewport = () => wrap.current?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]') ?? null
  const [away, setAway] = useState(false)
  const stick = useRef(true)
  const followLatest = () => {
    const v = viewport()
    if (v && stick.current) v.scrollTop = v.scrollHeight
  }
  useLayoutEffect(followLatest)
  useEffect(() => {
    stick.current = true
    const v = viewport()
    if (v) v.scrollTop = v.scrollHeight
  }, [conv?.id])
  useEffect(() => {
    const v = viewport()
    if (!v) return
    const on = () => {
      stick.current = near(v)
      setAway(!near(v))
    }
    v.addEventListener('scroll', on, { passive: true })
    return () => v.removeEventListener('scroll', on)
  }, [])
  const msgs = conv?.msgs ?? EMPTY_MSGS
  const users = useMemo(() => usersByReply(msgs), [msgs])
  const lastAi = msgs.findLast((m) => m.role === 'ai')?.id
  const last = msgs.at(-1)?.id
  return (
    <div ref={wrap} className="relative min-h-0 flex-1" data-testid="ai-chat-list">
      <ScrollArea className="h-full">
        {msgs.length || sending ? (
          <div
            role="log"
            aria-label={tr('ai.conversation')}
            aria-live="polite"
            aria-busy={sending}
            className="flex flex-col gap-[18px] px-3.5 pt-4 pb-2"
          >
            {msgs.map((m) => (
              <Msg key={m.id} m={m} user={users.get(m)} isLastAi={m.id === lastAi} isLast={m.id === last} busy={busy} />
            ))}
            {sending && conv && <Streaming docId={docId} convId={conv.id} followLatest={followLatest} />}
          </div>
        ) : (
          <div className="page-in absolute inset-0 flex flex-col items-center justify-center gap-2 px-3 pb-16 text-center" data-testid="ai-chat-empty">
            <Icon icon={AiChat02Icon} size={32} className="mb-1 text-ink-3" />
            <p className="text-[13px] text-ink-2">{tr('ai.noConversations')}</p>
            <EmptyActions />
          </div>
        )}
      </ScrollArea>
      <button
        type="button"
        className="chat-latest"
        data-hidden={away ? undefined : ''}
        onClick={() => viewport()?.scrollTo({ top: viewport()!.scrollHeight, behavior: 'smooth' })}
        data-testid="ai-chat-latest"
      >
        <Icon icon={ArrowDown02Icon} size={14} />
        {tr('ai.jumpToLatest')}
      </button>
    </div>
  )
}

const Msg = memo(function Msg({ m, user, isLastAi, isLast, busy }: { m: ChatMsg; user?: ChatUserMsg; isLastAi: boolean; isLast: boolean; busy: boolean }) {
  useTranslation()
  if (m.role === 'note')
    return (
      <div className="chat-note" data-testid="ai-chat-note">
        {m.text}
      </div>
    )
  if (m.role === 'user') return <UserMsg m={m} isLast={isLast} busy={busy} />
  return <AiMsg m={m} user={user} isLastAi={isLastAi} busy={busy} />
})

const copy = (text: string) => void writeClipboardText(text).catch(() => {})

function IconBtn({ icon, label, onClick, disabled, children, testId }: { icon: Parameters<typeof Icon>[0]['icon']; label: string; onClick: () => void; disabled?: boolean; children?: string; testId?: string }) {
  useTranslation()
  return (
    <Tip label={label}>
      <button type="button" className="chat-ib" onClick={onClick} disabled={disabled} aria-label={label} data-testid={testId}>
        <Icon icon={icon} size={14} />
        {children && <span>{children}</span>}
      </button>
    </Tip>
  )
}

function UserMsg({ m, isLast, busy }: { m: ChatUserMsg; isLast: boolean; busy: boolean }) {
  useTranslation()
  const editing = useChat((s) => s.editing === m.id)
  if (editing) return <UserEditor m={m} />
  return (
    <>
      <div className="chat-u" data-testid="ai-chat-user" data-mode={m.edit ? 'edit' : 'chat'}>
        <Tip label={m.edit ? tr('ai.editDocument') : tr('ai.chat')}>
          <div className="chat-bubble select-text" data-edit={m.edit ? '' : undefined}>
            {m.text}
          </div>
        </Tip>
        {!!m.action?.found.length && <Attached a={m.action} />}
        <div className="chat-uacts">
          <IconBtn icon={PencilEdit01Icon} label={tr('ai.editAndResend')} disabled={busy} onClick={() => useChat.setState({ editing: m.id })} testId="ai-chat-edit" />
          <IconBtn icon={Copy01Icon} label={tr('common.copy')} onClick={() => copy(m.text)} />
        </div>
      </div>
      {m.failedReply && (
        <div className="chat-a text-ink-1" data-testid="ai-chat-failed-reply">
          <AiHead preset={m.failedReply.preset} label={m.failedReply.label} />
          <ChatMd text={m.failedReply.raw} />
        </div>
      )}
      <AnimatePresence>
        {m.failed && (
          <PresenceDiv className="chat-err" data-stopped={m.failureKind === 'stopped' ? '' : undefined} data-reply={m.failedReply ? '' : undefined} data-testid="ai-chat-error">
            <span className="select-text">{m.failed}</span>
            {(m.failureKind === 'unauthorized' || m.failureKind === 'quota') && (
              <Button variant="link" size="xs" className="h-auto p-0 text-ink-2" onClick={() => openSettings('ai')} data-testid="ai-chat-error-settings">
                {tr('ai.settingsAi')}
              </Button>
            )}
            {isLast && (
              <Button variant="outline" size="xs" disabled={busy} onClick={() => retryChat(m.id)} data-testid="ai-chat-retry">
                {tr('editor.wikiGloss.retry')}
              </Button>
            )}
          </PresenceDiv>
        )}
      </AnimatePresence>
    </>
  )
}

function Attached({ a }: { a: ChatAction }) {
  useTranslation()
  const what = a.id === 'dedupe' ? tr('ai.duplicate') : tr('discover.catalog.unknown')
  const words = a.found.slice(0, 12).map((w) => w.replace(/ /g, ' ')).join('、') + (a.found.length > 12 ? tr('ai.andMore', { v0: a.found.length }) : '')
  return (
    <Tip side="bottom" label={`${what}：${words}`}>
      <div className="chat-attach" data-testid="ai-chat-attach">
        <Icon icon={CheckListIcon} size={13} />
        {tr('ai.tagLibraryCheckAttached')} {what} {a.found.length}
      </div>
    </Tip>
  )
}

function UserEditor({ m }: { m: ChatUserMsg }) {
  useTranslation()
  const [text, setText] = useState(m.text)
  const sendKey = usePrefs((s) => s.chatSendKey)
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const t = ta.current
    if (!t) return
    t.focus()
    t.setSelectionRange(t.value.length, t.value.length)
  }, [])
  useEffect(() => grow(ta.current, 240), [text])
  const cancel = () => useChat.setState({ editing: null })
  return (
    <div className="chat-ueditor" data-testid="ai-chat-user-editor">
      <textarea
        ref={ta}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isSendKey(e, sendKey)) {
            e.preventDefault()
            resendEdited(m.id, text)
          } else if (e.key === 'Escape') {
            e.stopPropagation()
            cancel()
          }
        }}
        aria-label={tr('ai.editRequest')}
      />
      <div className="flex items-center gap-1.5">
        <span className="mr-auto text-[11px] text-ink-3">{tr('ai.aNewConversationWillBranchFromHere')}</span>
        <Button variant="ghost" size="sm" className="text-ink-2" onClick={cancel}>
          {tr('common.cancel')}
        </Button>
        <Button size="sm" className="font-semibold" disabled={!text.trim()} onClick={() => resendEdited(m.id, text)} data-testid="ai-chat-resend">
          {tr('ai.send')}
        </Button>
      </div>
    </div>
  )
}

function AiHead({ preset, label }: { preset: string; label: string }) {
  useTranslation()
  return (
    <div className="chat-ahead">
      <ProviderIcon preset={preset} size={16} />
      <span className="truncate">{label}</span>
    </div>
  )
}

function AiMsg({ m, user, isLastAi, busy }: { m: ChatAiMsg; user?: ChatUserMsg; isLastAi: boolean; busy: boolean }) {
  useTranslation()
  const a = altOf(m)
  const text = altText(a, user?.edit ?? false)
  const many = m.alts.length > 1
  return (
    <div className="chat-a" data-testid="ai-chat-ai">
      <AiHead preset={a.preset} label={a.label} />
      {text && <ChatMd text={text} />}
      {a.hidden && <div className="text-[12px] text-ink-3" data-testid="ai-chat-hidden">{tr('ai.changesFromAiHidden')}</div>}
      {a.card && user && <ChangeCard key={m.alt} m={m} a={a} user={user} />}
      <div className="chat-aacts" data-keep={many ? '' : undefined}>
        <IconBtn icon={Copy01Icon} label={tr('common.copy')} onClick={() => copy(proseOf(a.raw) || a.raw)} />
        {isLastAi && (
          <IconBtn icon={RepeatIcon} label={tr('ai.regenerate')} disabled={busy} onClick={() => regenChat(m.id)} testId="ai-chat-regen">
            {tr('ai.regenerate')}
          </IconBtn>
        )}
        {many && (
          <span className="chat-alt" data-testid="ai-chat-alts">
            <IconBtn icon={ArrowLeft01Icon} label={tr('ai.previous')} disabled={m.alt === 0} onClick={() => setAlt(m.id, m.alt - 1)} testId="ai-chat-alt-prev" />
            <span className="tabular-nums">
              {m.alt + 1} / {m.alts.length}
            </span>
            <IconBtn icon={ArrowRight01Icon} label={tr('ai.next')} disabled={m.alt === m.alts.length - 1} onClick={() => setAlt(m.id, m.alt + 1)} testId="ai-chat-alt-next" />
          </span>
        )}
      </div>
    </div>
  )
}

function Streaming({ docId, convId, followLatest }: { docId: string; convId: string; followLatest: () => void }) {
  useTranslation()
  const s = useChat(({ sending }) => sending?.docId === docId && sending.convId === convId ? sending : null)
  useLayoutEffect(followLatest)
  if (!s) return null
  const prose = proseOf(s.text, true)
  const gen = s.edit && /```/.test(s.text)
  return (
    <div className="chat-a" data-testid="ai-chat-streaming">
      <AiHead preset={s.preset} label={s.label} />
      {prose && <ChatMd text={prose} />}
      {gen ? (
        <div className="chat-card-box" data-testid="ai-chat-generating">
          <div className="chat-gen">
            <span>{tr('ai.generatingChanges')}</span>
            <span className="chat-gen-bar" />
          </div>
        </div>
      ) : (
        !prose && (
          <div className="chat-wait" data-testid="ai-chat-wait">
            <i />
            <i />
            <i />
            <span>{s.thinking ? tr('ai.receivedCharacters', { v0: s.thinking.toLocaleString('en-US'), count: s.thinking }) : tr('ai.waiting')}</span>
          </div>
        )
      )}
    </div>
  )
}

const STATUS: Record<string, string> = { get applied() { return tr('ai.applied') }, get reviewed() { return tr('ai.partiallyApplied') }, get branch() { return tr('ai.openedInANewTab') }, get here() { return tr('ai.applied') } }

function ChangeCard({ m, a, user }: { m: ChatAiMsg; a: ChatAlt; user: ChatUserMsg }) {
  useTranslation()
  const card = a.card!
  const plan = useMemo(() => cardPlan(user, a), [user, a, i18n.resolvedLanguage])
  const applied = useDoc((s) => card.status === 'applied' && isCardResult(m.id, s.doc) ? s.doc : null)
  const canUndo = useHistory((s) => !!applied && isCardEdit(m.id, applied, s.pastStates.at(-1)?.doc) && canUndoCard(card, applied))
  return (
    <div className="chat-card-box" data-testid="ai-change-card" data-status={card.status}>
      <div className="chat-card-h">
        <span>{plan.changes.length ? tr('ai.changes', { v0: plan.changes.length, count: plan.changes.length }) : tr('ai.noChanges')}</span>
        {STATUS[card.status] && (
          <span className="chat-pill" data-testid="ai-chat-card-status">
            {STATUS[card.status]}
          </span>
        )}
        {canUndo && (
          <Button type="button" variant="ghost" size="sm" className="chat-undo -my-1" onClick={() => undoCard(m.id)} data-testid="ai-chat-card-undo">
            {tr('common.undo')}
          </Button>
        )}
      </div>
      <div className="chat-changes">
        {plan.changes.slice(0, 5).map((c) => (
          <Change key={c.key} c={c} />
        ))}
        <AnimatePresence initial={false}>
          {card.expanded && plan.changes.length > 5 && (
            <PresenceDiv collapse className="-mt-2 overflow-hidden">
              <div className="grid gap-2 pt-2">
                {plan.changes.slice(5).map((c) => <Change key={c.key} c={c} />)}
              </div>
            </PresenceDiv>
          )}
        </AnimatePresence>
        {plan.changes.length > 5 && (
          <button type="button" className="chat-more" onClick={() => toggleCardExpanded(m.id)} data-testid="ai-chat-card-more">
            {card.expanded ? tr('artists.artistsPage.collapse') : tr('ai.showAllChanges', { v0: plan.changes.length, count: plan.changes.length })}
          </button>
        )}
        {plan.skipped.map((t) => (
          <div key={t} className="text-[12px] text-ink-2">
            {t}
          </div>
        ))}
      </div>
      {plan.changes.length > 0 && (
        <div className="chat-acts">
          <Button variant={card.status === 'none' ? 'default' : 'outline'} size="sm" className="font-semibold" onClick={() => applyCard(m.id)} data-testid="ai-chat-card-apply">
            {tr('ai.apply')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => previewCard(m.id)} data-testid="ai-chat-card-preview">
            {tr('ai.preview')}
          </Button>
          <Button variant="ghost" size="sm" className="text-ink-2" onClick={() => openCardInTab(m.id)} data-testid="ai-chat-card-tab">
            {tr('ai.openInANewTab')}
          </Button>
        </div>
      )}
    </div>
  )
}

function Change({ c }: { c: AiChange }) {
  useTranslation()
  const chips: [string, string][] = []
  let title = ''
  if (c.kind === 'section') {
    title = c.title
    for (const x of c.diff.added) chips.push(['add', `+ ${chipLiteral(x)}`])
    for (const x of c.diff.removed) chips.push(['rm', chipLiteral(x)])
    for (const r of c.diff.reweighted) chips.push(['w', `${chipLiteral(r.chip)} ${formatWeight(r.from)} → ${formatWeight(r.chip.weight)}`])
    for (const x of c.diff.disabled) chips.push(['w', tr('ai.disable', { v0: chipLiteral(x) })])
    for (const x of c.diff.enabled) chips.push(['w', tr('ai.enable', { v0: chipLiteral(x) })])
    if (c.diff.rename) chips.push(['w', tr('ai.renameTo', { v0: c.diff.rename[1] })])
    if (!chips.length) chips.push(['w', tr('ai.reorder')])
  } else if (c.kind === 'newSection') {
    title = tr('ai.newBlock', { v0: c.section.name })
    for (const x of c.section.chips) chips.push(['add', `+ ${chipLiteral(x)}`])
  } else if (c.kind === 'setting') {
    title = c.title
    chips.push(['w', `${c.from} → ${c.to}`])
  } else title = c.line
  return (
    <div className="grid gap-1" data-testid="ai-chat-change" data-kind={c.kind}>
      <div className="flex flex-wrap items-center gap-x-1.5 text-[12px] font-medium text-ink-2" data-testid="ai-chat-change-head">
        {c.kind === 'section' ? (
          <>
            {c.box.kind === 'char' && <span>{c.title.split(' › ')[0]} ›</span>}
            <Tint s={c.before} />
          </>
        ) : c.kind === 'newSection' ? (
          <>{tr('ai.newBlockPrefix')}<Tint s={c.section} /></>
        ) : title}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {chips.map(([k, t], i) => (
            <span key={i} className={cn('chat-chip', k)}>
              {k === 'rm' && <span className="sr-only">{tr('ai.removed')} </span>}
              {t}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
