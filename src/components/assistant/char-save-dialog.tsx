import { currentLang, t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { create, useStore } from 'zustand'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { sectionTint } from '@/components/editor/labels'
import { characterLabel } from '@/lib/character-label'
import { saveDefaults, saveMode } from '@/lib/char-save'
import { templateFromCharacter } from '@/lib/char-template'
import { cn } from '@/lib/utils'
import type { DocStore } from '@/store/doc'
import { useLibrary } from '@/store/library'
import type { Character, Section } from '@/types'
import { templateSaved } from './template-edit'
import { TemplateImage } from './template-preview'

const useCharSave = create<{ store: DocStore | null; charId: string | null; n: number }>()(() => ({ store: null, charId: null, n: 0 }))
/** One save box for the character ⋯ menu, its right-click menu and the character panel. */
export const openCharSave = (store: DocStore, charId: string) => useCharSave.setState((s) => ({ store, charId, n: s.n + 1 }))
const close = () => useCharSave.setState({ charId: null })

export function CharSaveDialog() {
  useTranslation()
  const store = useCharSave((s) => s.store)
  const charId = useCharSave((s) => s.charId)
  const n = useCharSave((s) => s.n)
  return <Dialog open={!!store && !!charId} onOpenChange={(o) => !o && close()}>{store && <Body key={n} store={store} charId={charId} />}</Dialog>
}

function Body({ store, charId }: { store: DocStore; charId: string | null }) {
  useTranslation()
  const doc = useStore(store, (s) => s.doc)
  const live = charId ? doc.characters.find((c) => c.id === charId) : undefined
  // Keep showing the last character while the box fades out.
  const [c, setC] = useState(live)
  if (live && live !== c) setC(live)
  if (!c) return null
  return <Form store={store} c={c} label={characterLabel(doc, c)} />
}

function Form({ store, c, label }: { store: DocStore; c: Character; label: string }) {
  useTranslation()
  const templates = useLibrary((s) => s.characterTemplates)
  const [init] = useState(() => saveDefaults(c, label, templates))
  const [name, setName] = useState(init.name)
  const [picked, setPicked] = useState(() => new Set(init.picked))
  const [keepImage, setKeepImage] = useState(true)
  const mode = useMemo(() => saveMode(c, name, picked, templates), [c, name, picked, templates])
  const sections = [...c.prompt, ...c.uc].filter((s) => picked.has(s.id))
  const tags = sections.reduce((n, s) => n + s.chips.length, 0)
  const ok = mode.kind === 'new' || mode.kind === 'overwrite'

  const run = () => {
    if (!ok) return
    const actions = store.getState()
    const content = templateFromCharacter(c, name.trim(), picked)
    const base = [...c.prompt, ...c.uc].filter((s) => picked.has(s.id)).map((s) => s.id)
    const before = { templateId: c.templateId, templateEdited: c.templateEdited, baseSections: c.baseSections }
    if (mode.kind === 'new') {
      const t = useLibrary.getState().saveCharacterTemplate(content)
      actions.updateCharacter(c.id, { templateId: t.id, templateEdited: undefined, baseSections: base })
      templateSaved(t, 'character')
    } else {
      const t = mode.template
      const { name: _, ...rest } = content
      const old = useLibrary.getState().updateCharacterTemplate(t.id, { ...rest, genderExtra: rest.genderExtra, note: c.note || undefined, work: c.work?.trim() || undefined, imageKey: keepImage ? t.imageKey : undefined })
      actions.updateCharacter(c.id, { templateEdited: undefined, baseSections: base })
      if (old)
        toast(tr('editor.charSaveDialog.overwroteCharacterTemplate', { v0: t.name }), {
          action: {
            label: tr('common.undo'),
            onClick: () => {
              useLibrary.getState().putCharacterTemplate(old)
              store.getState().updateCharacter(c.id, before)
            },
          },
        })
    }
    close()
  }

  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const next = new Set(p)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const hint =
    mode.kind === 'clash'
      ? { tone: 'text-danger', text: tr('editor.charSaveDialog.aCharacterTemplateNamedAlreadyExists', { v0: mode.template.name }) }
      : mode.kind === 'overwrite'
        ? { tone: 'text-warn', text: tr('editor.charSaveDialog.willOverwriteCharacterTemplate', { v0: mode.template.name }) }
        : mode.kind === 'same'
          ? { tone: 'text-ink-2', text: tr('editor.charSaveDialog.matchesTemplate', { v0: mode.template.name }) }
          : null
  const overwriting = mode.kind === 'overwrite' || mode.kind === 'same'
  const image = overwriting ? mode.template.imageKey : undefined

  return (
    <DialogContent
      className="w-[460px] max-w-[calc(100%-2rem)] gap-0 overflow-hidden rounded-xl bg-work p-0 text-ink-1 shadow-(--shadow-pop) ring-line sm:max-w-[calc(100%-2rem)]"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        const input = (e.currentTarget as HTMLElement | null)?.querySelector<HTMLInputElement>('[data-char-save-name]')
        input?.focus()
        input?.select()
      }}
      data-testid="char-save"
    >
      <header className="flex items-center py-3 pr-11 pl-4">
        <DialogTitle className="text-[13px] font-semibold">{tr('editor.charSaveDialog.saveAsCharacterTemplate')}</DialogTitle>
        <DialogDescription className="sr-only">{tr('editor.charSaveDialog.nameAndBlocksToSave')}</DialogDescription>
      </header>
      <div className="flex min-w-0 flex-col gap-3 px-4 pt-1 pb-4">
        <label className="flex min-w-0 flex-col gap-1">
          <span className="text-[12px] font-medium text-ink-2">{tr('settings.name')}</span>
          <Input
            className={cn('h-7 text-[13px] md:text-[13px]', mode.kind === 'clash' && 'border-danger focus-visible:border-danger')}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                run()
              }
            }}
            aria-invalid={mode.kind === 'clash' || undefined}
            data-char-save-name=""
            data-testid="char-save-name"
          />
          <AnimatePresence initial={false}>
            {hint && (
              <motion.span
                key="hint"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
                className="overflow-hidden"
              >
                <span className={cn('block truncate pt-0.5 text-[12px]', hint.tone)} data-testid="char-save-hint" data-kind={mode.kind}>
                  {hint.text}
                </span>
              </motion.span>
            )}
            {image && (
              <motion.span
                key="keep"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
                className="overflow-hidden"
              >
                <span className="flex cursor-pointer items-center gap-2.5 pt-1.5">
                  <Checkbox checked={keepImage} onCheckedChange={(v) => setKeepImage(v === true)} data-testid="char-save-keep-image" />
                  <TemplateImage imageKey={image} className="h-10 w-[30px] shrink-0 rounded-sm" />
                  <span className="text-[13px] text-ink-1">{tr('editor.charSaveDialog.keepOriginalImage')}</span>
                </span>
              </motion.span>
            )}
          </AnimatePresence>
        </label>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[12px] font-medium text-ink-2">{tr('editor.charSaveDialog.block')}</span>
          <div className="flex min-w-0 flex-col rounded-lg border border-line px-1 pt-0.5 pb-1.5">
            <Group title={tr('editor.charSaveDialog.positive')} list={c.prompt} picked={picked} onToggle={toggle} />
            <Group title={tr('storage.negative')} list={c.uc} picked={picked} onToggle={toggle} />
          </div>
        </div>
      </div>
      <footer className="flex items-center gap-2 border-t border-line py-2.5 pr-3.5 pl-4">
        <span className="flex-1 text-[12px] text-ink-2" data-testid="char-save-count">
          {tr('editor.charSaveDialog.summary', { blocks: currentLang() === 'zh' ? sections.length : tr('editor.counts.blocks', { count: sections.length }), tags: currentLang() === 'zh' ? tags : tr('editor.counts.tags', { count: tags }) })}</span>
        <DialogClose asChild>
          <Button variant="outline" size="lg" data-testid="char-save-cancel">
            {tr('common.cancel')}</Button>
        </DialogClose>
        <Button size="lg" className="px-3 font-semibold" disabled={!ok} onClick={run} data-testid="char-save-run">
          {overwriting ? tr('editor.charSaveDialog.overwrite') : tr('common.save')}
        </Button>
      </footer>
    </DialogContent>
  )
}

function Group({ title, list, picked, onToggle }: { title: string; list: readonly Section[]; picked: ReadonlySet<string>; onToggle: (id: string, on: boolean) => void }) {
  useTranslation()
  if (!list.length) return null
  return (
    <>
      <span className="px-1.5 pt-1.5 pb-0.5 text-[11px] text-ink-3">{title}</span>
      {list.map((s) => (
        <label key={s.id} className="flex h-[30px] min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 transition-colors duration-(--dur-fast) hover:bg-surface-2" data-testid="char-save-section" data-id={s.id}>
          <Checkbox checked={picked.has(s.id)} onCheckedChange={(v) => onToggle(s.id, v === true)} />
          <span className={cn('flex min-w-0 items-center gap-2', s.muted && 'opacity-50')}>
            <span className="shrink-0 text-[13px] font-semibold" style={{ color: sectionTint(s.color) }}>
              {s.name}
            </span>
            <span className="shrink-0 text-[12px] text-ink-2">{s.chips.length}</span>
            <span className="min-w-0 truncate text-[12px] text-ink-3">{s.chips.map((x) => x.text).join(', ')}</span>
          </span>
        </label>
      ))}
    </>
  )
}
