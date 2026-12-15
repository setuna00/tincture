import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type RefObject } from 'react'
import { toast } from 'sonner'
import { AlertCircleIcon, FileSyncIcon } from '@hugeicons/core-free-icons'
import { ChipFace, chipAttrs } from '@/components/editor/chip-face'
import { sectionTint, sectionVars } from '@/components/editor/labels'
import { GenderIcon } from '@/components/gender'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tip } from '@/components/tip'
import { applyPlan, nothingLeft, pickedSummary, planTitle, rejectedCounts, rejectLines, tagChanges, type AiChange, type AiGroup, type AiPlan, type TagChange } from '@/lib/ai-doc'
import { formatWeight } from '@/lib/nai'
import { cn } from '@/lib/utils'
import { AGENT_SOURCE, closeAiImport, importAiFile, isJsonFile, settleAgent, useAiImport, type AiPreview } from '@/store/ai-import'
import { docIdOf, undoIfUnchanged } from '@/store/doc'
import { getDocStore } from '@/store/tabs'
import { recordAiVersion } from '@/store/versions'
import { useUi } from '@/store/ui'
import type { Chip, Doc, Section } from '@/types'

export function AiImportHost() {
  useTranslation()
  const open = useAiImport((s) => s.open)
  const preview = useAiImport((s) => s.preview)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeAiImport()}>
      {preview ? <PlanForm preview={preview} /> : <PasteForm />}
    </Dialog>
  )
}

const UC_TINT = { color: 'oklch(var(--section-tint-l) 0.12 var(--hue-uc))' }

function PasteForm() {
  useTranslation()
  const error = useAiImport((s) => s.error)
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const readFile = (f: File | undefined) => {
    if (!f) return
    if (!isJsonFile(f)) return useAiImport.setState({ error: tr('ai.isNotAJsonFile', { v0: f.name }) })
    void importAiFile(f)
  }
  return (
    <DialogContent className="sm:max-w-[480px]" data-own-drop data-testid="ai-paste">
      <div className="flex flex-col gap-1">
        <DialogTitle className="text-[13px] font-semibold">{tr('ai.importAiResponse')}</DialogTitle>
        <DialogDescription className="text-[12px] text-ink-2">{tr('ai.reviewChangesThenSelectWhichToApply')}</DialogDescription>
      </div>
      <button
        type="button"
        className={cn('flex items-center gap-2 rounded-md border border-dashed px-3 py-2.5 text-left text-[12px] text-ink-2 transition-colors', over ? 'border-lamp-text bg-lamp-text/8' : 'border-line-strong hover:bg-surface-2')}
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          readFile(e.dataTransfer.files[0])
        }}
        data-testid="ai-paste-drop"
      >
        <Icon icon={FileSyncIcon} size={14} className="text-ink-2" />
        {tr('ai.ctrlVToPasteAnAiResponse')}
      </button>
      <input ref={input} type="file" accept=".json,application/json" className="hidden" onChange={(e) => readFile(e.target.files?.[0])} data-testid="ai-paste-file" />
      <p className="flex min-h-[18px] items-center gap-1.5 text-[12px] text-destructive transition-opacity duration-150 data-[empty]:opacity-0" data-empty={error ? undefined : ''} data-testid="ai-paste-error">
        {error && (
          <>
            <Icon icon={AlertCircleIcon} size={14} />
            {error}
          </>
        )}
      </p>
    </DialogContent>
  )
}

const GROUPS: { g: AiGroup; label: string }[] = [
  { g: 'prompt', get label() { return tr('editor.labels.positive') } },
  { g: 'uc', get label() { return tr('storage.negative') } },
  { g: 'char', get label() { return tr('ai.characters') } },
  { g: 'settings', get label() { return tr('editor.paramsPanel.parameters') } },
]

function PlanForm({ preview }: { preview: AiPreview }) {
  useTranslation()
  const { plan, tabId } = preview
  const fromAgent = preview.source === AGENT_SOURCE
  const store = getDocStore(tabId)
  const doc = store.getState().doc
  const [picks, setPicks] = useState(() => new Set(plan.changes.filter((c) => c.defaultOn).map((c) => c.key)))
  // Rejected tag keys (or a whole change's key) → the reason, '' when none was written.
  const [rejected, setRejected] = useState<Map<string, string>>(() => new Map())
  const [asking, setAsking] = useState<string | null>(null)
  const [seen, setSeen] = useState(plan)
  if (seen !== plan) {
    setSeen(plan)
    setPicks(new Set(plan.changes.filter((c) => c.defaultOn).map((c) => c.key)))
    setRejected(new Map())
    setAsking(null)
  }
  const contentRef = useRef<HTMLDivElement>(null)
  const pick = (key: string, on: boolean) =>
    setPicks((p) => {
      const n = new Set(p)
      if (on) n.add(key)
      else n.delete(key)
      return n
    })
  const changeOf = (key: string) => plan.changes.find((c) => key === c.key || key.startsWith(`${c.key}|`))
  const toggle = (key: string, on: boolean) => {
    pick(key, on)
    // Checking a change again starts it over: its tag rejections and reason go.
    if (on) setRejected((m) => new Map([...m].filter(([k]) => k !== key && !k.startsWith(`${key}|`))))
  }
  const act: Act = {
    rejected,
    asking,
    ask: setAsking,
    reject: (key, reason = '') => {
      setAsking(null)
      const c = changeOf(key)
      if (!c) return
      const next = new Map(rejected).set(key, reason)
      setRejected(next)
      if (key === c.key || nothingLeft(c, next)) pick(c.key, false)
    },
    undo: (key) => {
      const c = changeOf(key)
      if (!c) return
      if (key === c.key) return toggle(key, true)
      setRejected((m) => {
        const n = new Map(m)
        n.delete(key)
        return n
      })
    },
  }
  const summary = pickedSummary(plan, picks)

  const apply = () => {
    // The dialog remains mounted while fading out; reject repeat submissions to avoid applying duplicate section IDs.
    if (!picks.size || !useAiImport.getState().open) return
    const before = store.getState().doc
    const next = applyPlan(before, plan, picks, rejected)
    const rejectedLines = rejectLines(plan, picks, rejected)
    useUi.getState().blur()
    store.getState().applyDoc(next)
    const after = store.getState().doc
    const undo = () => undoIfUnchanged(store, after)
    toast(tr('ai.appliedChangesFrom', { v0: fromAgent ? tr('ai.aiAgent') : tr('ai.ai'), v1: picks.size, count: picks.size }), { action: { label: tr('artists.artistsPage.undo'), onClick: undo } })
    if (after !== before) void recordAiVersion(docIdOf(after, tabId), after, picks.size, useAiImport.getState().preview?.request || undefined)
    useAiImport.getState().preview?.onApplied?.(picks.size, plan.changes.length, after, rejectedLines, before)
    settleAgent({ applied: [...picks], rejected: rejectedLines })
    closeAiImport()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    if ((e.target as HTMLElement).closest('button:not([role=checkbox])')) return
    e.preventDefault()
    apply()
  }

  return (
    <DialogContent
      ref={contentRef}
      className="grid max-h-[calc(100dvh-64px)] w-[760px] max-w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl bg-work p-0 text-ink-1 shadow-(--shadow-pop) ring-line sm:max-w-[calc(100%-2rem)]"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        contentRef.current?.focus()
      }}
      onKeyDown={onKeyDown}
      data-own-drop
      data-testid="ai-import"
    >
      <header className="flex items-center gap-2.5 py-3 pr-11 pl-4">
        <DialogTitle className="shrink-0 text-[13px] font-semibold">{fromAgent ? tr('ai.aiAgentChanges') : tr('ai.importAiResponse')}</DialogTitle>
        <span className="min-w-0 truncate text-[12px] text-ink-2">{doc.meta.title}</span>
        <DialogDescription className="sr-only">{tr('ai.selectChangesToApplyToTheCurrent')}</DialogDescription>
      </header>
      <ScrollArea className="min-h-0 border-y border-line">
        <div className="flex animate-in flex-col gap-4 px-4 py-3.5 duration-150 fade-in-0">
          {plan.comment && <Analysis text={plan.comment} />}
          <Summary plan={plan} />
          {GROUPS.map(({ g, label }) => {
            const list = plan.changes.filter((c) => c.group === g)
            if (!list.length) return null
            return (
              <section key={g} data-testid={`ai-group-${g}`}>
                <div className="mb-1.5 text-[13px] font-semibold" style={g === 'uc' ? UC_TINT : undefined}>
                  {label}
                </div>
                <div className="flex flex-col divide-y divide-dashed divide-line">
                  {list.map((c) => (
                    <Row key={c.key} change={c} doc={doc} on={picks.has(c.key)} onChange={(v) => toggle(c.key, v)} act={act} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      </ScrollArea>
      <footer className="flex items-center gap-2.5 py-2.5 pr-3.5 pl-4">
        <span className="min-w-0 flex-1 truncate text-right text-[12px] text-ink-2" data-testid="ai-import-summary">
          {summary ? (
            <>
              {tr('ai.changes2')}<span className="font-medium text-ink-1">{summary}</span>
            </>
          ) : (
            tr('ai.noChangesSelected')
          )}
        </span>
        <Button variant="outline" size="lg" onClick={closeAiImport}>
          {tr('common.cancel')}
        </Button>
        <Button size="lg" className="px-3 font-semibold" disabled={!picks.size} onClick={apply} data-testid="ai-import-apply">
          {tr('ai.apply')} <span className="font-mono text-[11px] opacity-60">↵</span>
        </Button>
      </footer>
    </DialogContent>
  )
}

function Analysis({ text }: { text: string }) {
  useTranslation()
  return (
    <div className="rounded-lg border border-line-strong px-2.5 py-2 text-[12px] leading-[1.7]" data-testid="ai-import-comment">
      <div className="font-semibold text-ink-1">{tr('ai.aiAnalysis')}</div>
      <p className="break-words whitespace-pre-wrap text-ink-1 select-text">{text}</p>
    </div>
  )
}

function Summary({ plan }: { plan: AiPlan }) {
  useTranslation()
  return (
    <div className="rounded-lg border border-line bg-shell px-2.5 py-2 text-[12px] leading-[1.7] text-ink-2" data-testid="ai-import-overview">
      <div className="font-semibold text-ink-1">{planTitle(plan)}</div>
      {plan.changes.map((c) => (
        <Tip key={c.key} label={c.line}>
          <div className="truncate">
            · {c.line}
          </div>
        </Tip>
      ))}
      {plan.skipped.map((t) => (
        <Tip key={t} label={t}>
          <div className="truncate text-ink-2">
            · {t}
          </div>
        </Tip>
      ))}
    </div>
  )
}

const charIndex = (doc: Doc, id: string) => doc.characters.findIndex((c) => c.id === id) + 1

interface Act {
  rejected: ReadonlyMap<string, string>
  asking: string | null
  ask: (key: string | null) => void
  reject: (key: string, reason?: string) => void
  undo: (key: string) => void
}

function Row({ change: c, doc, on, onChange, act }: { change: AiChange; doc: Doc; on: boolean; onChange: (v: boolean) => void; act: Act }) {
  useTranslation()
  const charId = c.kind === 'char' ? c.charId : c.kind === 'newChar' || c.kind === 'deleteChar' ? null : c.kind === 'setting' ? null : c.box.kind === 'char' ? c.box.charId : null
  const badge = charId ? <span className="imp-badge size-4 text-[11px]">{charIndex(doc, charId)}</span> : null
  const reason = on ? '' : (act.rejected.get(c.key) ?? '')
  return (
    <ReasonPop k={c.key} reason={reason} edit={!on} act={act} label={rejectLabel().act}>
      <RejectMenu k={c.key} rejected={!on} reason={reason} act={act} label={rejectLabel()}>
        <div className="flex items-start gap-2 py-2 first:pt-0.5" data-testid="ai-change" data-kind={c.kind}>
          <PopoverAnchor asChild>
            <Checkbox className="mt-0.5" checked={on} onCheckedChange={(v) => onChange(v === true)} aria-label={c.title} data-testid="ai-change-check" />
          </PopoverAnchor>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="imp-dim flex min-w-0 flex-col gap-1.5" data-off={on ? undefined : ''}>
              <Body c={c} badge={badge} on={on} act={act} />
            </div>
            {reason && (
              <p className="text-[12px] break-words text-ink-2" data-testid="ai-change-reason">
                {tr('ai.reason')}{reason}
              </p>
            )}
          </div>
        </div>
      </RejectMenu>
    </ReasonPop>
  )
}

/** What rejecting does, as the menu says it: per tag change, or (no tag) for the whole change. */
function rejectLabel(t?: TagChange): { act: string; undo: string } {
  if (!t) return { act: tr('ai.doNotApplyHere'), undo: tr('ai.restoreApplication') }
  if (t.mark === 'add') return { act: tr('ai.doNotAdd'), undo: tr('ai.restoreAddition') }
  if (t.mark === 'rm') return { act: tr('ai.keep'), undo: tr('ai.restoreRemoval') }
  if (t.mark === 'off') return { act: tr('ai.keepEnabled'), undo: tr('ai.restoreDisabling') }
  if (t.mark === 'on') return { act: tr('ai.keepDisabled'), undo: tr('ai.restoreEnabling') }
  return { act: tr('ai.keepWeight', { v0: formatWeight(t.old?.weight ?? 1) }), undo: tr('ai.restoreTo', { v0: formatWeight(t.chip.weight) }) }
}

/** Right-click menu to reject a change or one tag, or undo it. */
function RejectMenu({ k, rejected, reason, act, label, children }: { k: string; rejected: boolean; reason: string; act: Act; label: { act: string; undo: string }; children: ReactElement }) {
  useTranslation()
  const asked = useRef(false)
  const ask = () => {
    asked.current = true
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(e) => {
          // Open the reason box only once the menu has let go of focus, or its focus trap closes the box at once.
          if (!asked.current) return
          asked.current = false
          e.preventDefault()
          act.ask(k)
        }}
        data-testid="ai-reject-menu"
      >
        {rejected ? (
          <>
            <ContextMenuItem onSelect={() => act.undo(k)} data-testid="ai-reject-undo">
              {label.undo}
            </ContextMenuItem>
            <ContextMenuItem onSelect={ask} data-testid="ai-reject-reason">
              {reason ? tr('ai.editReason') : tr('ai.addReason')}
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem onSelect={() => act.reject(k)} data-testid="ai-reject">
              {label.act}
            </ContextMenuItem>
            <ContextMenuItem onSelect={ask} data-testid="ai-reject-reason">
              {label.act}{tr('ai.withAReason')}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The reason box; it opens under the PopoverAnchor inside (a tag, or a change's checkbox). */
function ReasonPop({ k, reason, edit, act, label, children }: { k: string; reason: string; edit: boolean; act: Act; label: string; children: ReactNode }) {
  useTranslation()
  const open = act.asking === k
  const input = useRef<HTMLInputElement>(null)
  return (
    <Popover open={open} onOpenChange={(o) => !o && act.ask(null)}>
      {children}
      <PopoverContent align="start" className="w-auto flex-row gap-1.5 p-2" onInteractOutside={() => input.current?.blur()} data-testid="ai-reason">
        {open && <ReasonBox input={input} initial={reason} ok={edit ? tr('common.save') : label} onDone={(r) => act.reject(k, r)} />}
      </PopoverContent>
    </Popover>
  )
}

function ReasonBox({ input, initial, ok, onDone }: { input: RefObject<HTMLInputElement | null>; initial: string; ok: string; onDone: (reason: string) => void }) {
  useTranslation()
  const [v, setV] = useState(initial)
  return (
    <>
      <Input
        ref={input}
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={(e) => {
          const text = e.currentTarget.value.trim()
          if (text !== initial) onDone(text)
        }}
        placeholder={tr('ai.reason2')}
        className="h-7 w-56 text-[12px]"
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          // The dialog applies on Enter; this Enter only confirms the reason.
          e.stopPropagation()
          if (e.nativeEvent.isComposing) return
          e.preventDefault()
          onDone(v.trim())
        }}
        data-testid="ai-reason-input"
      />
      <Button size="sm" className="h-7" onClick={() => onDone(v.trim())} data-testid="ai-reason-ok">
        {ok}
      </Button>
    </>
  )
}

function Head({ children }: { children: ReactNode }) {
  useTranslation()
  return <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] font-semibold">{children}</div>
}
export const Tint = ({ s, children }: { s: Section; children?: ReactNode }) => (
  <>
    <i className="size-[7px] shrink-0 rounded-[2px]" style={{ background: sectionTint(s.color) }} />
    <span style={{ color: sectionTint(s.color) }}>{children ?? s.name}</span>
  </>
)
const Gray = ({ children }: { children: ReactNode }) => <span className="text-[12px] font-normal text-ink-2">{children}</span>

function Body({ c, badge, on, act }: { c: AiChange; badge: ReactNode; on: boolean; act: Act }) {
  useTranslation()
  switch (c.kind) {
    case 'section': {
      return (
        <>
          <Head>
            {badge}
            {badge && <span className="text-ink-2">{c.title.split(' › ')[0]} ›</span>}
            <Tint s={c.before} />
            {c.diff.rename && <Gray>→ {c.diff.rename[1]}</Gray>}
            <Gray>{rejectedCounts(c, act.rejected)}</Gray>
          </Head>
          <TagCard section={c.after} changes={tagChanges(c)} on={on} act={act} />
        </>
      )
    }
    case 'newSection':
      return (
        <>
          <Head>
            {badge}
            <span>{tr('storage.newBlock')}</span>
            <Tint s={c.section} />
            <Gray>{[c.afterName ? tr('ai.placeAfter', { v0: c.afterName }) : tr('ai.placeAtTheEnd'), rejectedCounts(c, act.rejected)].filter(Boolean).join(' · ')}</Gray>
          </Head>
          <TagCard section={c.section} changes={tagChanges(c)} on={on} act={act} />
        </>
      )
    case 'deleteSection':
      return (
        <>
          <Head>
            {badge}
            <span>{tr('editor.sectionCard.deleteBlock')}</span>
            <s className="inline-flex items-center gap-1.5 decoration-ink-1 decoration-[1.5px]">
              <Tint s={c.section} />
            </s>
          </Head>
          <div className="opacity-50">
            <Card section={c.section} />
          </div>
        </>
      )
    case 'char':
      return (
        <Head>
          {badge}
          <span>{c.title}</span>
          <Gray>{c.parts.join(tr('ai.separators.comma'))}</Gray>
        </Head>
      )
    case 'newChar':
      return (
        <>
          <Head>
            <span>{tr('ai.newCharacter')}</span>
            <GenderIcon gender={c.character.gender} extra={c.character.genderExtra} size={14} />
            <span>{c.title}</span>
          </Head>
          {[...c.character.prompt, ...c.character.uc].map((s) => (
            <Card key={s.id} section={s} title />
          ))}
        </>
      )
    case 'deleteChar':
      return (
        <Head>
          <span>{tr('editor.characterOps.deleteCharacter2')}</span>
          <s className="decoration-ink-1 decoration-[1.5px]">{c.title}</s>
        </Head>
      )
    case 'setting':
      return (
        <div className="flex items-center gap-2 text-[13px]">
          <span className="w-16 shrink-0 text-ink-2">{c.title}</span>
          <span className="text-[12px] font-medium">
            {c.from} → {c.to}
          </span>
        </div>
      )
  }
}

function Card({ section, title }: { section: Section; title?: boolean }) {
  useTranslation()
  return (
    <div className="imp-sec" style={sectionVars(section.color)}>
      {title && (
        <div className="imp-sec-h">
          <i style={{ background: sectionTint(section.color) }} />
          <span style={{ color: sectionTint(section.color) }}>{section.name}</span>
        </div>
      )}
      <div className="flex flex-wrap gap-1">
        {section.chips.map((ch: Chip) => (
          <span key={ch.id} className="chip tpl-chip" {...chipAttrs(ch)} data-chip-id={undefined} data-testid="ai-chip">
            <ChipFace chip={ch} />
          </span>
        ))}
      </div>
    </div>
  )
}

/** An edited section's chips with their changes marked; changed tags can be rejected one by one. */
function TagCard({ section, changes, on, act }: { section: Section; changes: TagChange[]; on: boolean; act: Act }) {
  useTranslation()
  return (
    <div className="imp-sec imp-diff" style={sectionVars(section.color)}>
      <div className="flex flex-wrap gap-1">
        {changes.map((t) => (
          <TagChip key={t.key} t={t} on={on} act={act} />
        ))}
      </div>
    </div>
  )
}

function TagChip({ t, on, act }: { t: TagChange; on: boolean; act: Act }) {
  useTranslation()
  const rej = !!t.mark && act.rejected.has(t.key)
  const reason = act.rejected.get(t.key) ?? ''
  // A rejected change shows what will be kept: the old weight or switch, the removed tag back.
  const chip = rej && t.old && t.mark !== 'rm' ? { ...t.chip, weight: t.old.weight, disabled: t.old.disabled } : t.chip
  const face = (
    <span className="chip tpl-chip" {...chipAttrs(chip)} data-chip-id={undefined} data-mk={t.mark} data-rej={rej ? '' : undefined} data-testid="ai-chip">
      <ChipFace chip={chip} from={t.mark === 'w' && !rej ? t.old?.weight : undefined} />
    </span>
  )
  if (!t.mark || !on) return face
  return (
    <ReasonPop k={t.key} reason={reason} edit={rej} act={act} label={rejectLabel(t).act}>
      <RejectMenu k={t.key} rejected={rej} reason={reason} act={act} label={rejectLabel(t)}>
        <PopoverAnchor asChild>
          <Tip label={rej ? (reason ? tr('ai.rejected', { v0: reason }) : tr('ai.rejected2')) : undefined}>{face}</Tip>
        </PopoverAnchor>
      </RejectMenu>
    </ReasonPop>
  )
}
