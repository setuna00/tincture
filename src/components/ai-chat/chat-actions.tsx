import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { Fragment, useMemo, useState } from 'react'
import { MagicWand01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { CHAT_ACTIONS, chatCheck, unknownWords } from '@/lib/ai-chat'
import { currentService, useAi } from '@/store/ai'
import { sendAction, useChat } from '@/store/chat'
import { useDoc } from '@/store/context'
import { useLibrary } from '@/store/library'

const none = () => tr('ai.noUnrecognizedTags')

function useUnknownCount(): number {
  const doc = useDoc((s) => s.doc)
  const variants = useLibrary((s) => s.variants)
  return useMemo(() => unknownWords(chatCheck(doc, variants)).length, [doc, variants])
}

function useBlocked() {
  const busy = useChat((s) => !!s.sending)
  const noService = useAi((s) => !currentService(s))
  return { busy, noService, off: busy || noService }
}

export function ActionsMenu() {
  useTranslation()
  const { noService, off } = useBlocked()
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu open={open && !off} onOpenChange={(o) => setOpen(o && !off)}>
      <DropdownMenuTrigger asChild>
        <Tip side="bottom" label={noService ? tr('ai.noAiServiceConfigured') : tr('ai.commonRequests')}>
          <button type="button" className="chat-rules chat-wand" aria-disabled={off || undefined} aria-label={tr('ai.commonRequests')} data-testid="ai-chat-actions-menu-btn">
            <Icon icon={MagicWand01Icon} size={15} />
          </button>
        </Tip>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-44" data-testid="ai-chat-actions-menu">
        <ActionItems onPick={() => setOpen(false)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function ActionItems({ onPick }: { onPick: () => void }) {
  useTranslation()
  const n = useUnknownCount()
  return (
    <>
      <DropdownMenuLabel className="text-[11px] font-normal text-ink-3">{tr('ai.commonRequests')}</DropdownMenuLabel>
      {CHAT_ACTIONS.map((a) => {
        const zero = a.id === 'spelling' && !n
        const item = (
          <DropdownMenuItem
            disabled={zero}
            onSelect={() => {
              onPick()
              void sendAction(a.id)
            }}
            data-testid="ai-chat-action-item"
            data-action={a.id}
          >
            {a.name}
            {a.id === 'spelling' ? <DropdownMenuShortcut className="tabular-nums">{n}</DropdownMenuShortcut> : !a.edit && <DropdownMenuShortcut>{tr('ai.chat')}</DropdownMenuShortcut>}
          </DropdownMenuItem>
        )
        return zero ? (
          <Tip key={a.id} side="right" label={none()}>
            <div>{item}</div>
          </Tip>
        ) : (
          <Fragment key={a.id}>{item}</Fragment>
        )
      })}
    </>
  )
}

export function EmptyActions() {
  useTranslation()
  const n = useUnknownCount()
  const { off } = useBlocked()
  return (
    <div className="mt-3 grid w-full max-w-[300px] grid-cols-3 gap-2" data-testid="ai-chat-actions">
      {CHAT_ACTIONS.map((a) => {
        const zero = a.id === 'spelling' && !n
        return (
          <Tip key={a.id} label={zero && !off ? none() : undefined}>
            <span className="flex min-w-0">
              <Button variant="outline" size="lg" className="w-full min-w-0 font-normal" disabled={off || zero} onClick={() => void sendAction(a.id)} data-testid="ai-chat-action" data-action={a.id}>
                {a.name}
                {a.id === 'spelling' && <span className="text-ink-3 tabular-nums">{n}</span>}
              </Button>
            </span>
          </Tip>
        )
      })}
    </div>
  )
}
