import { t as tr } from '@/i18n'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowDown01Icon, Delete02Icon, Tick02Icon, ViewIcon, ViewOffIcon } from '@hugeicons/core-free-icons'
import { cn } from 'cn'
import { Icon } from '@/components/icon'
import { Collapse, Field } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useNai } from '@/store/nai'
import { AI_PRESETS, presetOf, removeServiceWithUndo, serviceName as originalServiceName, useAi, type AiConn, type AiPresetId, type AiRule, type AiServiceConf } from '@/store/ai'

// Keep display adapters here until the AI store and filename parser are localized in their own batches.
function presetName(id: AiPresetId, fallback: string): string {
  const keys = { siliconflow: 'settings.siliconflow', zhipu: 'settings.zhipu', qwen: 'settings.qwen', doubao: 'settings.doubao', custom: 'settings.customService' } as const
  return id in keys ? tr(keys[id as keyof typeof keys]) : fallback
}
function serviceName(s: AiServiceConf): string {
  if (s.preset !== 'custom') return presetName(s.preset, originalServiceName(s))
  try { return new URL(s.url).host || tr('settings.customService') } catch { return tr('settings.customService') }
}

function connLine(s: AiServiceConf, conn: AiConn | undefined, token: string): { text: string; error?: boolean } | null {
  const nai = presetOf(s.preset).naiToken
  if (nai ? !token : !s.key.trim()) return { text: nai ? tr('settings.noNaiToken') : tr('settings.noApiKey') }
  if (!conn) return null
  if (conn.state === 'checking') return { text: tr('settings.checking') }
  if (conn.state === 'done') return conn.models.length ? { text: tr('settings.connected') } : null
  const key = conn.error === 'unauthorized' ? (nai ? 'settings.invalidNaiToken' : 'settings.invalidApiKey')
    : conn.error === 'quota' ? 'settings.quotaError' : conn.error === 'blocked' ? 'settings.blockedError'
      : conn.error === 'server' ? 'settings.serverError' : 'settings.networkError'
  return { text: tr(key), error: true }
}

function showDeleteUndo(label: string, undo: () => void) {
  toast(tr('settings.deletedItem', { v0: label }), { action: { label: tr('common.undo'), onClick: undo } })
}

function removeWithUndo<T extends { id: string }>(label: string, item: T, list: () => T[], save: (l: T[]) => void) {
  const i = list().findIndex((x) => x.id === item.id)
  save(list().filter((x) => x.id !== item.id))
  showDeleteUndo(label, () => save(list().some((x) => x.id === item.id) ? list() : [...list().slice(0, i), item, ...list().slice(i)]))
}

export function ServiceRow({ s, open, onToggle, autoFocus, onFocused }: { s: AiServiceConf; open: boolean; onToggle: () => void; autoFocus: boolean; onFocused: () => void }) {
  useTranslation()
  const conn = useAi((st) => st.conn[s.id])
  const token = useNai((st) => st.token)
  const preset = presetOf(s.preset)
  const [draftKey, setKey] = useState<string | null>(null)
  const key = draftKey ?? s.key
  const [url, setUrl] = useState(s.url)
  const [shown, setShown] = useState(false)
  const save = (patch: Partial<AiServiceConf>, check = false) => {
    const cur = useAi.getState().services.find((x) => x.id === s.id)
    if (!cur) return
    useAi.getState().saveService({ ...cur, ...patch })
    if (check) void useAi.getState().check(s.id)
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const undoId = `ai-key-undo-${s.id}`
  const commit = (field: 'key' | 'url', v: string) => {
    clearTimeout(timer.current)
    if (field === 'key') setKey(null)
    const cur = useAi.getState().services.find((x) => x.id === s.id)
    const value = v.trim()
    if (!cur || value === cur[field]) return
    save({ [field]: value }, true)
    if (field !== 'key' || !cur.key) return void toast.dismiss(undoId)
    toast(tr(value ? 'settings.apiKeyUpdated' : 'settings.apiKeyCleared'), {
      id: undoId,
      action: { label: tr('common.undo'), onClick: () => {
        const latest = useAi.getState().services.find((x) => x.id === s.id)
        if (latest?.preset === cur.preset && latest.url === cur.url && latest.key === value) save({ key: cur.key }, true)
      } },
    })
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  const edit = (field: 'key' | 'url', v: string) => {
    ;(field === 'key' ? setKey : setUrl)(v)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(field, v), 600)
  }
  const changePreset = (id: AiPresetId) => {
    const p = presetOf(id)
    const cur = useAi.getState().services.find((x) => x.id === s.id)
    // Preserve the debounced key draft for undo because providers may reveal a key only once.
    const prev = cur && { preset: cur.preset, key: key.trim() || cur.key, url: url.trim() || cur.url, model: cur.model }
    clearTimeout(timer.current)
    setKey(null)
    setUrl('')
    save({ preset: id, key: '', url: '', model: p.model ?? '' }, !!p.naiToken)
    if (prev?.key)
      toast(tr('settings.apiKeyCleared'), {
        id: undoId,
        action: {
          label: tr('common.undo'),
          onClick: () => {
            setKey(null)
            setUrl(prev.url)
            save(prev, true)
          },
        },
      })
  }
  const line = connLine(s, conn, token)
  const remove = () => showDeleteUndo(tr('settings.serviceName', { v0: serviceName(s) }), removeServiceWithUndo(s.id))
  return (
    <div data-testid="ai-service" data-open={open ? '' : undefined} data-preset={s.preset}>
      <button type="button" className="flex min-h-8 w-full items-center gap-2.5 px-4 py-1 text-left transition-colors hover:bg-surface-2/60" onClick={onToggle} aria-expanded={open} data-testid="ai-service-head">
        <span className="w-[6.5rem] shrink-0 truncate text-[13px] text-ink-1">{serviceName(s)}</span>
        <span className={cn('min-w-0 truncate font-mono text-[12px]', s.model.trim() ? 'text-ink-2' : 'text-ink-3')} data-testid="ai-service-model">
          {s.model.trim() || tr('settings.noModelSelected')}
        </span>
        {line && (
          <span className={cn('ml-auto shrink-0 text-[12px]', line.error ? 'text-danger' : 'text-ink-2')} data-testid="ai-service-status" data-state={conn?.state ?? 'none'}>
            {line.text}
          </span>
        )}
        <Icon icon={ArrowDown01Icon} size={14} className={cn('shrink-0 text-ink-2 transition-transform duration-200', !line && 'ml-auto', open && 'rotate-180')} />
      </button>
      <Collapse open={open}>
        <div className="flex flex-col gap-2 border-t border-line bg-shell px-4 py-2.5">
          {!preset.naiToken && (
          <Field label={tr('settings.service')}>
            <Select value={s.preset} onValueChange={(v) => changePreset(v as AiPresetId)}>
              <SelectTrigger
                className="w-40 text-[12px]"
                aria-label={tr('settings.service')}
                ref={(el) => {
                  if (el && autoFocus) {
                    el.focus()
                    onFocused()
                  }
                }}
                data-testid="ai-service-preset"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AI_PRESETS.filter((p) => !p.naiToken).map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {presetName(p.id as AiPresetId, p.name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          )}
          <Field label="API Key">
            {preset.naiToken ? (
              <span className="text-[12px] text-ink-2" data-testid="ai-service-nai-token">{tr('settings.usesNaiToken')}</span>
            ) : (
              <InputGroup className="w-72">
                <InputGroupInput
                  type={shown ? 'text' : 'password'}
                  className="font-mono text-[12px]"
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => edit('key', e.target.value)}
                  onBlur={() => commit('key', key)}
                  onKeyDown={(e) => e.key === 'Enter' && commit('key', key)}
                  aria-label="API Key"
                  data-testid="ai-service-key"
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" className="text-ink-2" onClick={() => setShown((v) => !v)} aria-label={shown ? tr('settings.hideApiKey') : tr('settings.showApiKey')} data-testid="ai-service-key-toggle">
                    <Icon icon={shown ? ViewOffIcon : ViewIcon} size={16} />
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            )}
          </Field>
          <Field label={tr('settings.address')}>
            {s.preset === 'custom' ? (
              <Input
                className="h-7 w-72 font-mono text-[12px]"
                value={url}
                placeholder="http://localhost:11434/v1"
                spellCheck={false}
                onChange={(e) => edit('url', e.target.value)}
                onBlur={() => commit('url', url)}
                onKeyDown={(e) => e.key === 'Enter' && commit('url', url)}
                aria-label={tr('settings.address')}
                data-testid="ai-service-url"
              />
            ) : (
              <span className="truncate font-mono text-[12px] text-ink-2" data-testid="ai-service-url-fixed">
                {preset.url}
              </span>
            )}
          </Field>
          <Field label={tr('common.model')}>
            <ModelPicker value={s.model} models={conn?.state === 'done' ? conn.models : []} onChange={(model) => save({ model })} />
          </Field>
          <div className="flex justify-end">
            <Button variant="ghost" size="xs" className="text-danger hover:text-danger" onClick={remove} data-testid="ai-service-delete">
              <Icon icon={Delete02Icon} size={14} />
              {tr('common.delete')}
            </Button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

function ModelPicker({ value, models, onChange }: { value: string; models: string[]; onChange: (model: string) => void }) {
  useTranslation()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const typed = q.trim()
  const pick = (m: string) => {
    onChange(m)
    setOpen(false)
    setQ('')
  }
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setQ('')
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="h-7 w-72 justify-between px-2.5 font-mono text-[12px] font-normal" data-testid="ai-service-model-picker">
          <span className={cn('truncate', !value && 'font-sans text-ink-3')}>{value || tr('settings.selectModel')}</span>
          <Icon icon={ArrowDown01Icon} size={14} className="shrink-0 text-ink-2" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0" data-testid="ai-model-menu">
        <Command>
          <CommandInput placeholder={models.length ? tr('settings.searchModel') : tr('settings.enterModel')} value={q} onValueChange={setQ} data-testid="ai-model-search" />
          <CommandList className="max-h-64">
            {models.length > 0 && (
              <CommandGroup>
                {models.map((m) => (
                  <CommandItem key={m} value={m} onSelect={() => pick(m)} className="font-mono text-[12px]" data-testid="ai-model-option">
                    <span className="truncate">{m}</span>
                    <Icon icon={Tick02Icon} size={14} className={cn('ml-auto shrink-0 text-ink-2', value !== m && 'invisible')} />
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {typed && !models.includes(typed) && (
              <CommandGroup forceMount>
                <CommandItem forceMount value={tr('settings.useModel', { v0: typed })} onSelect={() => pick(typed)} data-testid="ai-model-use">
                  <span className="truncate">
                    {tr('settings.useModelPrefix')}<b className="font-mono font-medium">{typed}</b>{tr('settings.useModelSuffix')}
                  </span>
                </CommandItem>
              </CommandGroup>
            )}
            {!typed && !models.length && <div className="px-2 py-3 text-center text-[12px] text-ink-3">{tr('settings.noModels')}</div>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function RuleRow({ r, open, onToggle, autoFocus, onFocused }: { r: AiRule; open: boolean; onToggle: () => void; autoFocus: boolean; onFocused: () => void }) {
  useTranslation()
  const update = (patch: Partial<AiRule>) => {
    const cur = useAi.getState().rules.find((x) => x.id === r.id)
    if (cur) useAi.getState().saveRule({ ...cur, ...patch })
  }
  const remove = () => removeWithUndo(tr('settings.ruleName', { v0: r.name.trim() || tr('common.untitled') }), r, () => useAi.getState().rules, (rules) => useAi.setState({ rules }))
  return (
    <div data-testid="ai-rule" data-open={open ? '' : undefined}>
      <div className="flex min-h-8 items-center gap-2.5 pr-3 transition-colors hover:bg-surface-2/60">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-1 pl-3 text-left" onClick={onToggle} aria-expanded={open} data-testid="ai-rule-head">
          <span className={cn('w-[6.5rem] shrink-0 truncate text-[13px]', r.name.trim() ? 'text-ink-1' : 'text-ink-3')}>{r.name.trim() || tr('common.untitled')}</span>
          <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2">{r.body.trim() || tr('settings.noContent')}</span>
          <Icon icon={ArrowDown01Icon} size={14} className={cn('shrink-0 text-ink-2 transition-transform duration-200', open && 'rotate-180')} />
        </button>
        <span className="shrink-0 text-[12px] text-ink-2">{tr('settings.selectedByDefault')}</span>
        <Switch size="sm" checked={r.on} onCheckedChange={(on) => update({ on })} aria-label={tr('settings.selectedByDefault')} data-testid="ai-rule-on" />
      </div>
      <Collapse open={open}>
        <div className="flex flex-col gap-2 border-t border-line bg-shell px-4 py-2.5">
          <Field label={tr('settings.name')}>
            <Input
              className="h-7 w-48 text-[13px]"
              value={r.name}
              placeholder={tr('settings.ruleNameExample')}
              ref={(el) => {
                if (el && autoFocus) {
                  el.focus()
                  onFocused()
                }
              }}
              onChange={(e) => update({ name: e.target.value })}
              data-testid="ai-rule-name"
            />
          </Field>
          <div className="flex items-start gap-3">
            <span className="w-14 shrink-0 pt-1.5 text-[12px] text-ink-2">{tr('settings.body')}</span>
            <Textarea className="min-h-20 flex-1 text-[13px]" value={r.body} placeholder={tr('settings.ruleBodyExample')} onChange={(e) => update({ body: e.target.value })} data-testid="ai-rule-body" />
          </div>
          <div className="flex justify-end">
            <Button variant="ghost" size="xs" className="text-danger hover:text-danger" onClick={remove} data-testid="ai-rule-delete">
              <Icon icon={Delete02Icon} size={14} />
              {tr('common.delete')}
            </Button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}
