import { t as tr } from '@/i18n'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Add01Icon, ArrowDown01Icon, Copy01Icon, Exchange01Icon } from '@hugeicons/core-free-icons'
import { toast } from 'sonner'
import { copyText } from '@/components/copy-button'
import { Icon } from '@/components/icon'
import { Seg } from '@/components/seg'
import { ServiceRow, RuleRow } from './ai-rows'
import { Page, Section, Row } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { newRuleId, newServiceId, presetOf, serviceKey, useAi, type AgentGen, type AgentMode, type AiPresetId, type AiRule, type AiServiceConf } from '@/store/ai'
import { useAgentConn, type AgentConn } from '@/store/agent'
import { useNai } from '@/store/nai'
import { formatTime } from '@/lib/format-time'
import { usePrefs, type ChatEntry, type ChatSendKey } from '@/store/prefs'
import { confirmChange } from '@/store/confirm'
import { agentSetup, type AgentClient } from '@/lib/agent-setup'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export function AiSettings() {
  useTranslation()
  const services = useAi((s) => s.services)
  const rules = useAi((s) => s.rules)
  const [openId, setOpenId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const naiNoneId = useId()
  useEffect(() => {
    const st = useAi.getState()
    for (const s of st.services) if (!st.conn[s.id] && serviceKey(s)) void st.check(s.id)
  }, [])
  const toggle = (id: string) => setOpenId((x) => (x === id ? null : id))
  const addService = (id: AiPresetId = 'deepseek') => {
    const p = presetOf(id)
    const s: AiServiceConf = { id: newServiceId(), preset: p.id, url: '', model: p.model ?? '', key: '' }
    useAi.getState().saveService(s)
    if (p.naiToken) void useAi.getState().check(s.id)
    setOpenId(s.id)
    setFocusId(s.id)
  }
  const nai = services.filter((s) => s.preset === 'novelai')
  const others = services.filter((s) => s.preset !== 'novelai')
  const tokenUsable = useNai((s) => s.token !== '' && !(s.account.status === 'error' && s.account.error === 'unauthorized'))
  // A jump from "Ask AI" lands on NovelAI when the saved NAI token can serve it.
  const jumpNai = tokenUsable && !nai.length
  const addRule = () => {
    const r: AiRule = { id: newRuleId(), name: '', body: '', on: true }
    useAi.getState().saveRule(r)
    setOpenId(r.id)
    setFocusId(r.id)
  }
  return (
    <Page title="AI" sub={tr('settings.aiHint')} testId="ai-settings">
      <Section title="NovelAI" sub={tr('settings.naiServiceHint')} testId="ai-services-nai" jump={jumpNai ? 'true' : undefined}>
        {nai.map((s) => (
          <ServiceRow key={s.id} s={s} open={openId === s.id} onToggle={() => toggle(s.id)} autoFocus={focusId === s.id} onFocused={() => setFocusId(null)} />
        ))}
        {!nai.length && (
          <div className="flex items-center gap-2.5 py-1 pr-3 pl-4" data-testid="ai-nai-none">
            <span id={naiNoneId} className="text-[13px] text-ink-2">{tr(tokenUsable ? 'settings.naiTokenUsable' : 'settings.notAdded')}</span>
            <Button variant="outline" size="xs" className="ml-auto" onClick={() => addService('novelai')} aria-describedby={naiNoneId} data-testid="ai-add-nai">
              <Icon icon={Add01Icon} size={14} />
              {tr('settings.addNovelAi')}
            </Button>
          </div>
        )}
      </Section>
      <Section title={tr('settings.otherServices')} sub={tr('settings.apiKeyPrivacy')} testId="ai-services">
        {others.map((s) => (
          <ServiceRow key={s.id} s={s} open={openId === s.id} onToggle={() => toggle(s.id)} autoFocus={focusId === s.id} onFocused={() => setFocusId(null)} />
        ))}
        <div className="flex px-3 py-1" data-jump-target={jumpNai ? undefined : true}>
          <Button variant="ghost" size="xs" className="text-ink-2" onClick={() => addService()} data-testid="ai-add-service">
            <Icon icon={Add01Icon} size={14} />
            {tr('settings.addService')}
          </Button>
        </div>
      </Section>
      <ChatSettings />
      <Section title={tr('settings.rules')} sub={tr('settings.rulesHint')} testId="ai-rules" jump="rules">
        {rules.map((r) => (
          <RuleRow key={r.id} r={r} open={openId === r.id} onToggle={() => toggle(r.id)} autoFocus={focusId === r.id} onFocused={() => setFocusId(null)} />
        ))}
        <div className="flex px-3 py-1">
          <Button variant="ghost" size="xs" className="text-ink-2" onClick={addRule} data-testid="ai-add-rule">
            <Icon icon={Add01Icon} size={14} />
            {tr('settings.addRule')}
          </Button>
        </div>
      </Section>
      <AgentSettings />
    </Page>
  )
}

const CHAT_ENTRY_HINT: Record<ChatEntry, string> = { get rail() { return tr('settings.railEntryHint') }, get tab() { return tr('settings.tabEntryHint') } }
const CHAT_SEND_HINT: Record<ChatSendKey, string> = { get enter() { return tr('settings.sendEnterHint') }, get shift() { return tr('settings.sendShiftHint') } }

function ChatSettings() {
  useTranslation()
  const entry = usePrefs((s) => s.chatEntry)
  const sendKey = usePrefs((s) => s.chatSendKey)
  const set = usePrefs((s) => s.set)
  return (
    <Section title={tr('settings.askAi')} testId="chat-settings">
      <Row label={tr('settings.entry')} hint={CHAT_ENTRY_HINT[entry]}>
        {({ labelId, describedBy }) => (
          <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={entry} onChange={(chatEntry) => set({ chatEntry })} options={{ rail: tr('settings.railButton'), tab: tr('settings.assistantTab') }} testId="chat-entry" />
        )}
      </Row>
      <Row label={tr('settings.sendKey')} hint={CHAT_SEND_HINT[sendKey]}>
        {({ labelId, describedBy }) => (
          <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={sendKey} onChange={(chatSendKey) => set({ chatSendKey })} options={{ enter: 'Enter', shift: 'Shift+Enter' }} testId="chat-send-key" />
        )}
      </Row>
    </Section>
  )
}

function agentHint(on: boolean, conn: AgentConn): string {
  if (!on) return tr('settings.agentDisabled')
  if (conn.state !== 'ready') return tr('settings.connecting')
  if (!conn.client && !conn.lastCall) return tr('settings.agentWaiting')
  return [tr('settings.connected'), conn.client, conn.lastCall ? tr('settings.agentLastCall', { v0: formatTime(conn.lastCall).slice(11) }) : ''].filter(Boolean).join(' · ')
}

const AGENT_MODE_HINT: Record<AgentMode, string> = { get preview() { return tr('settings.previewHint') }, get direct() { return tr('settings.directApplyHint') } }
const AGENT_GEN_HINT: Record<AgentGen, string> = { get confirm() { return tr('settings.confirmGenerateHint') }, get direct() { return tr('settings.directGenerateHint') } }

/** The MCP key from the backend; null in test mode (no key) or before it loads. */
function useAgentKey() {
  const [key, setKey] = useState<string | null>(null)
  // Copying right after the page opens must wait for the key, or the command would go out without it.
  const ready = useRef<Promise<string | null>>(Promise.resolve(null))
  useEffect(() => {
    let live = true
    ready.current = fetch('/api/agent/key', { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ key: string | null }>) : null))
      .then((r) => r?.key ?? null)
      .catch(() => null)
    void ready.current.then((k) => live && setKey(k))
    return () => {
      live = false
    }
  }, [])
  const rotate = async () => {
    if (!(await confirmChange(tr('settings.rotateKeyTitle'), tr('settings.rotateKeyBody'), tr('settings.change')))) return
    try {
      const r = await fetch('/api/agent/key', { method: 'POST' })
      if (!r.ok) throw new Error(String(r.status))
      const next = ((await r.json()) as { key: string }).key
      ready.current = Promise.resolve(next)
      setKey(next)
      toast(tr('settings.keyRotated'))
    } catch {
      toast.error(tr('settings.cannotRotateKey'))
    }
  }
  return { key, ready, rotate }
}

function AgentSettings() {
  useTranslation()
  const agent = useAi((s) => s.agent)
  const setAgent = useAi((s) => s.setAgent)
  const conn = useAgentConn()
  const url = `${location.origin}/mcp`
  const { key, ready, rotate } = useAgentKey()
  const off = agent.on ? undefined : ''
  const copy = (client: AgentClient, what: string) => void ready.current.then((k) => copyText(agentSetup(client, url, k), what))
  const command = (name: string) => tr('settings.namedCommand', { v0: name })
  const config = (name: string) => tr('settings.namedConfiguration', { v0: name })
  // `hint` says where the copied text goes; `what` names it in the "copied" toast.
  const targets: { id: AgentClient; name: string; hint: string; what: string }[] = [
    { id: 'claude', name: 'Claude Code', hint: tr('settings.agentCopyTerminal'), what: command('Claude Code') },
    { id: 'codex', name: 'Codex', hint: 'config.toml', what: config('Codex') },
    { id: 'gemini', name: 'Gemini CLI', hint: tr('settings.agentCopyTerminal'), what: command('Gemini CLI') },
    { id: 'vscode', name: 'VS Code', hint: 'mcp-config.json', what: config('VS Code') },
    { id: 'cline', name: 'Cline', hint: 'JSON', what: config('Cline') },
    { id: 'cherry', name: 'Cherry Studio', hint: 'JSON', what: config('Cherry Studio') },
    { id: 'generic', name: tr('settings.agentCopyGeneric'), hint: tr('settings.agentCopyGenericHint'), what: tr('settings.configuration') },
  ]
  return (
    <Section title={tr('settings.agent')} sub={tr('settings.agentHint')} testId="agent-settings">
      <Row label={tr('settings.allowAgent')} hint={agentHint(agent.on, conn)}>
        {({ describedBy }) => (
          <Switch aria-describedby={describedBy} checked={agent.on} onCheckedChange={(on) => setAgent({ on })} aria-label={tr('settings.allowAgent')} data-testid="agent-on" />
        )}
      </Row>
      <div className="transition-opacity duration-200 data-[off]:pointer-events-none data-[off]:opacity-45" data-off={off} inert={!agent.on} data-testid="agent-sub">
        <div className="flex items-start gap-6 px-4 py-3 pl-10 max-md:flex-col max-md:gap-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[13px] text-ink-1">{tr('settings.address')}</span>
            <span className="font-mono text-[12px] break-all text-ink-2" data-testid="agent-url">
              {url}
            </span>
          </div>
          <div className="flex shrink-0 gap-2 pt-0.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" data-testid="agent-copy">
                  <Icon icon={Copy01Icon} size={14} />
                  {tr('settings.copyConfiguration')}
                  <Icon icon={ArrowDown01Icon} size={14} className="text-ink-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {targets.map((t) => (
                  <DropdownMenuItem key={t.id} onSelect={() => copy(t.id, t.what)} data-testid={`agent-copy-${t.id}`}>
                    {t.name}
                    <DropdownMenuShortcut className="pl-4 text-[12px] tracking-normal text-ink-3">{t.hint}</DropdownMenuShortcut>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {key && (
              <Button variant="outline" size="sm" onClick={() => void rotate()} data-testid="agent-rotate-key">
                <Icon icon={Exchange01Icon} size={14} />
                {tr('settings.rotateKey')}
              </Button>
            )}
          </div>
        </div>
        <div className="border-t border-line">
          <Row label={tr('settings.onDocumentEdit')} hint={AGENT_MODE_HINT[agent.mode]} note={tr('settings.listApplyHint')} aside={{ text: tr('settings.hiddenApplyHint'), show: agent.mode === 'preview', testId: 'agent-mode-hidden' }} indent>
            {({ labelId, describedBy }) => (
              <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={agent.mode} onChange={(mode) => setAgent({ mode })} options={{ preview: tr('settings.previewFirst'), direct: tr('settings.applyDirectly') }} testId="agent-mode" />
            )}
          </Row>
        </div>
        <div className="border-t border-line">
          <Row label={tr('settings.onGenerate')} hint={AGENT_GEN_HINT[agent.gen]} aside={{ text: tr('settings.hiddenGenerateHint'), show: agent.gen === 'confirm', testId: 'agent-gen-hidden' }} indent>
            {({ labelId, describedBy }) => (
              <Seg aria-labelledby={labelId} aria-describedby={describedBy} value={agent.gen} onChange={(gen) => setAgent({ gen })} options={{ confirm: tr('settings.confirmEveryTime'), direct: tr('settings.generateDirectly') }} testId="agent-gen" />
            )}
          </Row>
        </div>
      </div>
    </Section>
  )
}
