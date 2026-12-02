import { useTranslation } from 'react-i18next'
import { t as tr, effectiveChipLang } from '@/i18n'
import { useMemo, useRef, useState } from 'react'
import { Add01Icon, Cancel01Icon, MinusSignIcon, Refresh01Icon, SquareLock02Icon, SquareUnlock02Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ChipFace, chipAttrs } from '@/components/editor/chip-face'
import { GenderIcon } from '@/components/gender'
import { genderExtraLabel } from '@/lib/gender'
import { useGenderOptions } from '@/lib/use-gender-options'
import { Icon } from '@/components/icon'
import { Seg } from '@/components/seg'
import { Slider } from '@/components/ui/slider'
import { Tip } from '@/components/tip'
import { clampPop, clampW, drawChip, genderPickKey, POP_MAX, POP_MIN, POP_STEP, pushCount, W_STEP, weightMainOf, weightRangeOf, weightRestOf, type ArtistWeight, type ArtistWeights, type Count, type GachaPool, type GenderPick } from '@/lib/gacha'
import { lookupTag } from '@/lib/tagdb'
import { toChip } from '@/lib/nai'
import { cn } from '@/lib/utils'
import type { Gender } from '@/types'

const STEP_BTN = 'grid h-full w-[30px] shrink-0 place-items-center bg-surface-2 text-ink-1 transition-colors duration-(--dur-fast) hover:bg-line-strong disabled:pointer-events-none disabled:opacity-40'

export function Stepper({ value, min, max, onChange, label, testId }: { value: number; min: number; max: number; onChange: (v: number) => void; label: string; testId: string }) {
  useTranslation()
  return (
    <span className="inline-flex h-7 items-stretch overflow-hidden rounded-md border border-line-strong bg-work" data-testid={testId}>
      <button type="button" className={cn(STEP_BTN, 'border-r border-line')} disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={tr('gacha.controls.decrease', { v0: label })}>
        <Icon icon={MinusSignIcon} size={16} />
      </button>
      <span className="grid min-w-[30px] place-items-center px-1 text-[13px] font-semibold text-ink-1 tabular-nums" data-testid={`${testId}-value`}>
        {value}
      </span>
      <button type="button" className={cn(STEP_BTN, 'border-l border-line')} disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={tr('gacha.controls.increase', { v0: label })}>
        <Icon icon={Add01Icon} size={16} />
      </button>
    </span>
  )
}

export function CountControl({ value, size, onChange, testId = 'gacha-count' }: { value: Count; size: number; onChange: (v: Count) => void; testId?: string }) {
  useTranslation()
  const cap = Math.max(size, 1)
  return (
    <span className="flex items-center gap-1.5">
      <Stepper value={value[0]} min={0} max={cap} onChange={(v) => onChange(pushCount(value, 0, v))} label={tr('gacha.controls.minimum')} testId={`${testId}-min`} />
      <span className="text-[12px] text-ink-2">{tr('gacha.controls.to')}</span>
      <Stepper value={value[1]} min={0} max={cap} onChange={(v) => onChange(pushCount(value, 1, v))} label={tr('gacha.controls.maximum')} testId={`${testId}-max`} />
    </span>
  )
}

const popNum = (v: number) => (v < 0 ? `−${Math.abs(v)}` : String(v))
export const popText = (v: number) => (v === 0 ? tr('gacha.controls.uniformRandom') : v === 1 ? tr('gacha.controls.byPopularity') : v === -1 ? tr('gacha.controls.lessPopular') : popNum(v))
export const popRule = (v: number) => (v === 0 || v === 1 || v === -1 ? popText(v) : tr('gacha.controls.drawMethod', { v0: popNum(v) }))

const snapStep = (v: number, dir: 1 | -1, step: number, clamp: (v: number) => number) => clamp((dir > 0 ? Math.floor(v / step + 1e-6) + 1 : Math.ceil(v / step - 1e-6) - 1) * step)

/** Number box: ↵ / blur commits, Esc discards, ↑↓ moves one step on the step grid. */
export function NumInput({ value, onChange, clamp, step, fmt = String, label, testId }: { value: number; onChange: (v: number) => void; clamp: (v: number) => number; step: number; fmt?: (v: number) => string; label: string; testId: string }) {
  const [draft, setDraft] = useState<string | null>(null)
  // Esc blurs synchronously, before setDraft(null) re-renders; the blur handler would otherwise commit the stale draft.
  const discard = useRef(false)
  const commit = () => {
    if (discard.current) {
      discard.current = false
      return
    }
    if (draft === null) return
    const v = Number(draft.trim().replace('−', '-'))
    if (draft.trim() && Number.isFinite(v)) onChange(clamp(v))
    setDraft(null)
  }
  return (
    <input
      className="h-7 w-14 shrink-0 rounded-md border border-line-strong bg-surface-2/60 text-center text-[13px] font-semibold text-ink-1 tabular-nums transition-colors duration-(--dur-fast) outline-none focus:border-lamp-text"
      value={draft ?? fmt(value)}
      inputMode="decimal"
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        else if (e.key === 'Escape') {
          setDraft(null)
          discard.current = true
          e.currentTarget.blur()
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault()
          setDraft(null)
          onChange(snapStep(value, e.key === 'ArrowUp' ? 1 : -1, step, clamp))
        }
      }}
      aria-label={label}
      data-testid={testId}
    />
  )
}

export function PopStepper({ value, onChange, testId }: { value: number; onChange: (v: number) => void; testId: string }) {
  useTranslation()
  return <NumInput value={value} onChange={onChange} clamp={clampPop} step={POP_STEP} fmt={popNum} label={tr('gacha.controls.drawMethodValue')} testId={testId} />
}

export type WeightPatch = Pick<GachaPool, 'weightMain'> | Pick<GachaPool, 'weightRest'> | Pick<GachaPool, 'weightRange'>
/** Main mode edits the first artist's and the others' weights; rand mode edits the [low, high] range. Unset values show `defaults` (the settings). */
export function WeightValues({ pool, defaults, onChange, testId = 'weight-values' }: { pool: Pick<GachaPool, 'weight' | 'weightMain' | 'weightRest' | 'weightRange'>; defaults?: Readonly<ArtistWeights>; onChange: (patch: WeightPatch) => void; testId?: string }) {
  useTranslation()
  if (pool.weight === 'main')
    return (
      <span className="flex items-center gap-1.5" data-testid={testId}>
        <span className="text-[12px] text-ink-2">{tr('gacha.controls.weightMain')}</span>
        <NumInput value={weightMainOf(pool, defaults)} onChange={(weightMain) => onChange({ weightMain })} clamp={clampW} step={W_STEP} label={tr('gacha.controls.weightMainValue')} testId={`${testId}-main`} />
        <span className="ml-1.5 text-[12px] text-ink-2">{tr('gacha.controls.weightRest')}</span>
        <NumInput value={weightRestOf(pool, defaults)} onChange={(weightRest) => onChange({ weightRest })} clamp={clampW} step={W_STEP} label={tr('gacha.controls.weightRestValue')} testId={`${testId}-rest`} />
      </span>
    )
  const [lo, hi] = weightRangeOf(pool, defaults)
  const setRange = (a: number, b: number) => onChange({ weightRange: [Math.min(a, b), Math.max(a, b)] })
  return (
    <span className="flex items-center gap-1.5" data-testid={testId}>
      <NumInput value={lo} onChange={(v) => setRange(v, hi)} clamp={clampW} step={W_STEP} label={tr('gacha.controls.weightMin')} testId={`${testId}-min`} />
      <span className="text-[12px] text-ink-2">{tr('gacha.controls.to')}</span>
      <NumInput value={hi} onChange={(v) => setRange(lo, v)} clamp={clampW} step={W_STEP} label={tr('gacha.controls.weightMax')} testId={`${testId}-max`} />
    </span>
  )
}

const popPos = (v: number) => ((v - POP_MIN) / (POP_MAX - POP_MIN)) * 100
export function PopSlider({ value, onChange, width, testId }: { value: number; onChange: (v: number) => void; width?: number; testId: string }) {
  useTranslation()
  const from = Math.min(popPos(0), popPos(value))
  const to = Math.max(popPos(0), popPos(value))
  return (
    <Tip label={tr('gacha.controls.0EqualProbability1ProbabilityProportionalTo')}>
      <div
        className="relative flex h-7 shrink-0 items-center"
        style={width ? { width } : { width: '100%' }}
        // react-hotkeys-hook ignores focused sliders; blur after mouse drags so page shortcuts work, but retain keyboard focus.
        onPointerUp={(e) => {
          const a = document.activeElement
          if (a instanceof HTMLElement && e.currentTarget.contains(a)) a.blur()
        }}
        data-testid={testId}
      >
        <span className="pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-line-strong" />
        <span className="pointer-events-none absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-lamp-text" style={{ left: `${from}%`, width: `${to - from}%` }} data-testid={`${testId}-fill`} />
        <span className="pointer-events-none absolute top-1/2 h-3 w-px -translate-y-1/2 bg-ink-3" style={{ left: `${popPos(0)}%` }} />
        <Slider
          className="relative z-[1] **:data-[slot=slider-range]:opacity-0 **:data-[slot=slider-thumb]:size-3.5 **:data-[slot=slider-thumb]:rounded-full **:data-[slot=slider-thumb]:border-lamp-text **:data-[slot=slider-thumb]:bg-lamp **:data-[slot=slider-track]:bg-transparent"
          value={[value]}
          min={POP_MIN}
          max={POP_MAX}
          step={POP_STEP}
          onValueChange={([v]) => onChange(clampPop(v))}
          aria-label={tr('gacha.controls.drawMethod2')}
        />
        <span className="pointer-events-none absolute inset-x-0 top-[22px] h-3.5 text-[11px] leading-[14px] whitespace-nowrap text-ink-2" aria-hidden>
          <span className="absolute left-0">{tr('gacha.controls.lessPopular')}</span>
          <span className="absolute left-1/2 -translate-x-1/2">{tr('gacha.controls.uniformRandom')}</span>
          <span className="absolute right-0">{tr('gacha.controls.byPopularity')}</span>
        </span>
      </div>
    </Tip>
  )
}
export function MainActions({
  label,
  onRoll,
  rollTestId,
  rollDisabled,
  locked,
  onLock,
  lockTestId,
}: {
  label: string
  onRoll: () => void
  rollTestId: string
  rollDisabled?: boolean
  locked: boolean
  onLock: () => void
  lockTestId: string
}) {
  useTranslation()
  return (
    <div className="flex gap-2">
      <Button className="h-7 min-w-0 flex-1 gap-2 text-[13px] font-semibold" onClick={onRoll} disabled={rollDisabled} data-testid={rollTestId}>
        <Icon icon={Refresh01Icon} size={14} />
        {label}
        <kbd className="ml-1 rounded-sm bg-black/15 px-1 text-[11px]">R</kbd>
      </Button>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            className={cn('size-7 shrink-0 p-0', locked && 'border-lamp-text text-lamp-text')}
            onClick={onLock}
            aria-label={locked ? tr('gacha.controls.unlock') : tr('gacha.controls.lock')}
            aria-pressed={locked}
            data-testid={lockTestId}
          >
            <Icon icon={locked ? SquareLock02Icon : SquareUnlock02Icon} size={16} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {locked ? tr('gacha.controls.lockedClickToUnlock') : tr('gacha.controls.lock')} <kbd className="ml-1 text-[11px] opacity-70">L</kbd>
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

export const WEIGHT_LABEL: Record<ArtistWeight, string> = { get none() { return tr('gacha.controls.noWeights') }, get main() { return tr('gacha.controls.primaryAndSecondary') }, get rand() { return tr('gacha.controls.random') } }
export const WeightSeg = ({ value, onChange }: { value: ArtistWeight; onChange: (v: ArtistWeight) => void }) => <Seg value={value} onChange={onChange} options={WEIGHT_LABEL} testId="gacha-weight" />

const PICK_LABEL = { get canon() { return tr('gacha.controls.canon') }, get female() { return tr('gacha.controls.female') }, get male() { return tr('gacha.controls.male') }, get other() { return tr('gacha.controls.other') } } as const
export const genderPickLabel = (g: GenderPick) => (typeof g === 'string' ? PICK_LABEL[g] : genderExtraLabel(g))
const PICKS: GenderPick[] = ['canon', 'female', 'male', 'other']

export function GenderToggles({ value, onChange, testId = 'gacha-genders' }: { value: readonly GenderPick[]; onChange: (v: GenderPick[]) => void; testId?: string }) {
  useTranslation()
  const exts = useGenderOptions()
  const keys = new Set(value.map(genderPickKey))
  const shown: GenderPick[] = [...PICKS, ...exts]
  for (const g of value) if (!shown.some((x) => genderPickKey(x) === genderPickKey(g))) shown.push(g)
  const toggle = (g: GenderPick) => {
    const on = keys.has(genderPickKey(g))
    if (on && value.length === 1) return
    onChange(shown.filter((x) => (genderPickKey(x) === genderPickKey(g) ? !on : keys.has(genderPickKey(x)))))
  }
  return (
    <span className="flex flex-wrap justify-end gap-1" role="group" aria-label={tr('gacha.controls.gender')} data-testid={testId}>
      {shown.map((g) => {
        const on = keys.has(genderPickKey(g))
        return (
          <button
            key={genderPickKey(g)}
            type="button"
            aria-pressed={on}
            className={cn(
              'inline-flex h-6 items-center gap-1 rounded-md border px-2 text-[12px] font-medium transition-colors',
              on ? 'border-line-strong bg-work text-ink-1 shadow-xs' : 'border-line text-ink-2 hover:text-ink-1',
            )}
            onClick={() => toggle(g)}
            data-testid={`${testId}-${typeof g === 'string' ? g : g.name}`}
          >
            {on && <Icon icon={Tick02Icon} size={14} className="text-lamp-text" />}
            {g !== 'canon' && <GenderIcon gender={typeof g === 'string' ? g : g.gender} size={14} />}
            {genderPickLabel(g)}
          </button>
        )
      })}
    </span>
  )
}

export function CharChipFace({ tag, gender }: { tag: string; gender?: Gender | null }) {
  useTranslation()
  const zh = effectiveChipLang('zh') === 'en' ? undefined : lookupTag(tag)?.zh
  return (
    <>
      {gender && (
        <span className="chip-alias opacity-100!" data-on="" aria-hidden>
          <GenderIcon gender={gender} size={14} />
        </span>
      )}
      <span className="chip-body">
        <span className="chip-en">
          <span className="chip-text">{tag}</span>
        </span>
        {zh && <span className="chip-zh">{zh}</span>}
      </span>
    </>
  )
}

export function RuleChip({
  pool,
  tag,
  off,
  gender,
  onToggle,
  onRemove,
}: {
  pool: Pick<GachaPool, 'kind'>
  tag: string
  off?: boolean
  gender?: Gender | null
  onToggle?: () => void
  onRemove?: () => void
}) {
  useTranslation()
  const chip = useMemo(() => ({ ...toChip(drawChip(pool, { tag })), id: tag }), [pool, tag])
  return (
    <Tip label={onToggle ? (off ? tr('gacha.controls.clickToRestore') : tr('gacha.controls.clickToExclude')) : undefined}>
      <span
        className={cn('chip group relative transition-opacity duration-150', onToggle && 'cursor-pointer', off && 'opacity-35 [&_.chip-text]:line-through')}
        {...chipAttrs(chip)}
        data-cat={pool.kind === 'char' ? 'character' : chipAttrs(chip)['data-cat']}
        data-off={off ? '' : undefined}
        onClick={onToggle}
        role={onToggle ? 'switch' : undefined}
        aria-checked={onToggle ? !off : undefined}
        data-testid="gacha-rule-chip"
        data-tag={tag}
      >
        {pool.kind === 'char' ? <CharChipFace tag={tag} gender={gender} /> : <ChipFace chip={chip} />}
        {onRemove && (
          <button
            type="button"
            className="chip-x"
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
            aria-label={tr('gacha.controls.remove', { v0: tag })}
            data-testid="gacha-rule-chip-remove"
          >
            <Icon icon={Cancel01Icon} size={14} />
          </button>
        )}
      </span>
    </Tip>
  )
}
