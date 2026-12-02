import { currentLang, t as tr } from '@/i18n'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Add01Icon, ArrowDown01Icon, Cancel01Icon, Delete02Icon } from '@hugeicons/core-free-icons'
import { cn } from 'cn'
import { ChipFace, chipAttrs } from '@/components/editor/chip-face'
import { sectionVars } from '@/components/editor/labels'
import { TagSuggest, useTagSuggest } from '@/components/editor/tag-suggest'
import { useAddTagKeys } from '@/components/editor/use-add-tag-keys'
import { GenderIcon } from '@/components/gender'
import { Icon } from '@/components/icon'
import { Seg } from '@/components/seg'
import { Row, Collapse, Field } from '@/components/settings/kit'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cleanTags, defTags, GENDER_LABEL, GENDER_PRESETS, GENDERS, presetVisible, type CustomGender } from '@/lib/gender'
import { parseNodeText } from '@/lib/lists'
import { looksLikePromptString, newId, parsePrompt, toChip } from '@/lib/nai'
import { lookupTag } from '@/lib/tagdb'
import { NSFW_MAX_LEVEL, usePrefs } from '@/store/prefs'
import type { Gender, TagEntry } from '@/types'

const levelOf = (t: string) => lookupTag(t)?.level ?? 0
const setCustoms = (f: (list: CustomGender[]) => CustomGender[]) => usePrefs.getState().set({ customGenders: f(usePrefs.getState().customGenders) })

export function MoreGenders() {
  useTranslation()
  const on = usePrefs((s) => s.moreGenders)
  const off = usePrefs((s) => s.genderPresetsOff)
  const customs = usePrefs((s) => s.customGenders)
  const nsfw = usePrefs((s) => s.nsfw)
  const set = usePrefs((s) => s.set)
  const [openId, setOpenId] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const presets = GENDER_PRESETS.filter((p) => presetVisible(p, NSFW_MAX_LEVEL[nsfw], levelOf))
  const add = () => {
    const c: CustomGender = { id: newId('gd'), name: '', gender: 'female', tags: [] }
    setCustoms((l) => [...l, c])
    setFocusId(c.id)
    setOpenId(c.id)
  }
  return (
    <div>
      <Row label={tr('settings.moreGenders')} hint={tr('settings.moreGendersHint')} note={tr('settings.existingCharactersUnchanged')}>
        {({ describedBy }) => (
          <Switch aria-describedby={describedBy} checked={on} onCheckedChange={(v) => set({ moreGenders: v })} aria-label={tr('settings.moreGenders')} data-testid="set-more-genders" />
        )}
      </Row>
      <Collapse open={on} testId="gender-list-wrap">
        <div>
          <div className="divide-y divide-line border-t border-line" data-testid="gender-list">
            {presets.map((p) => (
              <div key={p.id} className="flex min-h-8 items-center gap-2.5 px-4 py-1 pl-10" data-testid="gender-preset" data-id={p.id}>
                <GenderIcon gender={p.gender} size={14} />
                <span className="w-[6.5rem] shrink-0 text-[13px] text-ink-1">{currentLang() === 'en' ? p.tags.join(', ') : p.name}</span>
                <span className="min-w-0 truncate text-[12px] text-ink-2">{defTags(p)}</span>
                <span className="ml-auto flex">
                  <Switch
                    size="sm"
                    checked={!off.includes(p.id)}
                    onCheckedChange={(v) => set({ genderPresetsOff: v ? off.filter((x) => x !== p.id) : [...off, p.id] })}
                    aria-label={currentLang() === 'en' ? p.tags.join(', ') : p.name}
                    data-testid="gender-preset-switch"
                  />
                </span>
              </div>
            ))}
            {customs.map((c) => (
              <CustomRow
                key={c.id}
                c={c}
                open={openId === c.id}
                onToggle={() => setOpenId((x) => (x === c.id ? null : c.id))}
                autoFocus={focusId === c.id}
                onFocused={() => setFocusId(null)}
              />
            ))}
            <div className="flex py-1 pl-8">
              <Button variant="ghost" size="xs" className="text-ink-2" onClick={add} data-testid="add-custom-gender">
                <Icon icon={Add01Icon} size={14} />
                {tr('settings.addGender')}
              </Button>
            </div>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

const genderSeg = () => Object.fromEntries(
  GENDERS.map((g) => [
    g,
    <span key={g} className="flex items-center gap-1">
      <GenderIcon gender={g} size={14} />
      {currentLang() === 'zh' ? GENDER_LABEL[g] : tr(g === 'female' ? 'settings.female' : g === 'male' ? 'settings.male' : 'settings.otherGender')}
    </span>,
  ]),
) as Record<Gender, ReactNode>

function CustomRow({ c, open, onToggle, autoFocus, onFocused }: { c: CustomGender; open: boolean; onToggle: () => void; autoFocus: boolean; onFocused: () => void }) {
  useTranslation()
  const update = (patch: Partial<CustomGender>) => setCustoms((l) => l.map((x) => (x.id === c.id ? { ...x, ...patch } : x)))
  const remove = () => {
    const i = usePrefs.getState().customGenders.findIndex((x) => x.id === c.id)
    setCustoms((l) => l.filter((x) => x.id !== c.id))
    toast(tr('settings.genderDeleted', { v0: c.name.trim() || tr('common.untitled') }), {
      action: { label: tr('common.undo'), onClick: () => setCustoms((l) => (l.some((x) => x.id === c.id) ? l : [...l.slice(0, i), c, ...l.slice(i)])) },
    })
  }
  return (
    <div data-testid="gender-custom" data-open={open ? '' : undefined}>
      <button
        type="button"
        className="flex min-h-8 w-full items-center gap-2.5 px-4 py-1 text-left transition-colors hover:bg-surface-2/60"
        onClick={onToggle}
        aria-expanded={open}
        data-testid="gender-custom-head"
      >
        <GenderIcon gender={c.gender} size={14} />
        <span className={cn('w-[6.5rem] shrink-0 truncate text-[13px]', c.name.trim() ? 'text-ink-1' : 'text-ink-3')}>{c.name.trim() || tr('common.untitled')}</span>
        <span className="min-w-0 truncate text-[12px] text-ink-2">{c.tags.length ? defTags(c) : tr('settings.noTags')}</span>
        <Icon icon={ArrowDown01Icon} size={14} className={cn('ml-auto shrink-0 text-ink-2 transition-transform duration-200', open && 'rotate-180')} />
      </button>
      <Collapse open={open}>
        <div className="flex flex-col gap-2 border-t border-line bg-shell px-4 py-2.5 pl-9">
          <Field label={tr('settings.name')}>
            <input
              className="h-6 w-40 rounded-md border border-line bg-work px-1.5 text-[13px] text-ink-1 outline-none focus:border-lamp-text"
              value={c.name}
              placeholder={tr('settings.genderExample')}
              ref={(el) => {
                if (el && autoFocus) {
                  el.focus()
                  onFocused()
                }
              }}
              onChange={(e) => update({ name: e.target.value })}
              data-testid="gender-custom-name"
            />
          </Field>
          <Field label={tr('settings.naiGender')}>
            <Seg aria-label={tr('settings.naiGender')} value={c.gender} onChange={(gender) => update({ gender })} options={genderSeg()} testId="gender-custom-base" />
          </Field>
          <Field label="tag">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-(--chip-gap-x) gap-y-(--chip-gap-y)" style={sectionVars('slate')} data-testid="gender-custom-tags">
              {c.tags.map((t) => (
                <TagChip key={t} tag={t} onRemove={() => update({ tags: c.tags.filter((x) => x !== t) })} />
              ))}
              <AddTagInput onAdd={(names) => update({ tags: cleanTags([...c.tags, ...names]) })} />
            </div>
          </Field>
          <div className="flex justify-end">
            <Button variant="ghost" size="xs" className="text-danger hover:text-danger" onClick={remove} data-testid="gender-custom-delete">
              <Icon icon={Delete02Icon} size={14} />
              {tr('common.delete')}
            </Button>
          </div>
        </div>
      </Collapse>
    </div>
  )
}

function TagChip({ tag, onRemove }: { tag: string; onRemove: () => void }) {
  useTranslation()
  const chip = { ...toChip(parsePrompt(tag)[0] ?? { text: tag, type: 'tag', weight: 1 }), id: tag }
  return (
    <span className="chip group relative" {...chipAttrs(chip)} data-testid="gender-custom-tag" data-tag={tag}>
      <ChipFace chip={chip} />
      <button type="button" className="chip-x" onClick={onRemove} aria-label={tr('settings.removeItem', { v0: tag })}>
        <Icon icon={Cancel01Icon} size={14} />
      </button>
    </span>
  )
}

function AddTagInput({ onAdd }: { onAdd: (names: string[]) => void }) {
  useTranslation()
  const [q, setQ] = useState('')
  const [focused, setFocused] = useState(false)
  const s = useTagSuggest(q)
  const open = focused && s.searching && s.results.length > 0
  const add = (names: string[], nextText: string | ((current: string) => string) = '') => {
    setQ(nextText)
    const clean = names.map((n) => n.trim()).filter(Boolean)
    if (clean.length) onAdd(clean)
  }
  const accept = (tag?: TagEntry, clear?: (current: string) => string) =>
    add(tag ? [tag.name] : parseNodeText(q), clear)
  const keys = useAddTagKeys(q, setQ, s, open, accept, { isolate: true })

  return (
    <TagSuggest
      s={s}
      open={focused}
      isolate
      onPick={accept}
      hints={
        <>
          <span>{tr('settings.selectSuggestion')}</span>
          <span>{tr('settings.completeEnglish')}</span>
        </>
      }
    >
      <input
        className="tag-input"
        placeholder="+ tag"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...keys}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (!looksLikePromptString(text)) return
          e.preventDefault()
          add(parseNodeText(text))
        }}
        data-testid="gender-custom-tag-input"
      />
    </TagSuggest>
  )
}
