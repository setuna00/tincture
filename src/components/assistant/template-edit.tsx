import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { ArrowDown01Icon, Delete02Icon, Exchange01Icon, Folder01Icon, FolderAddIcon, ImageUpload01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { GenderSelect } from '@/components/gender'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { knownWorks, templateFromPrompt, workSuggestions } from '@/lib/char-template'
import { useCharWorks, WORK_CTX } from '@/lib/char-works'
import { genderValueOfPrompt, sameGender, type GenderValue } from '@/lib/gender'
import { parsePrompt, toChip } from '@/lib/nai'
import { prepareImage, saveTemplateImage } from '@/lib/template-images'
import { useGenderOptions } from '@/lib/use-gender-options'
import { nameTaken } from '@/lib/names'
import { captureUndo } from '@/lib/undo'
import { cn } from '@/lib/utils'
import { confirmSave } from '@/store/confirm'
import { nextCharColor } from '@/store/doc'
import { useLibrary, type CharacterTemplate, type SectionTemplate } from '@/store/library'
import { TemplateImage } from './template-preview'
import { WorkPicker } from './work-picker'
import { pickerCommand, pickerOption } from './picker-command'

type Kind = 'section' | 'character'
interface Draft {
  work: string
  onCreated?: (t: CharacterTemplate) => void
}
const useTemplateEdit = create<{ id: string | null; kind: Kind; draft: Draft | null; n: number }>()(() => ({ id: null, kind: 'section', draft: null, n: 0 }))
export const openTemplateEdit = (id: string, kind: Kind = 'section') => useTemplateEdit.setState((s) => ({ id, kind, draft: null, n: s.n + 1 }))
export const openTemplateCreate = (draft: Draft) => useTemplateEdit.setState((s) => ({ id: null, kind: 'character', draft, n: s.n + 1 }))
export function templateSaved(t: SectionTemplate | CharacterTemplate, kind: Kind = 'section') {
  toast.success(tr(kind === 'character' ? 'editor.templateEdit.savedCharacterTemplate' : 'editor.templateEdit.savedBlockTemplate', { name: t.name }), {
    action: { label: tr('editor.templateEdit.edit'), onClick: () => openTemplateEdit(t.id, kind) },
  })
}
const closeTemplateEdit = () => useTemplateEdit.setState({ id: null, draft: null })

export const normFolder = (s: string) =>
  s
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean)
    .join('/')

type Target = { kind: 'section'; t: SectionTemplate } | { kind: 'character'; t: CharacterTemplate } | { kind: 'new'; draft: Draft }
const subject = (x: Target | null) => (!x ? null : x.kind === 'new' ? x.draft : x.t)
const BLANK: Pick<CharacterTemplate, 'id' | 'name' | 'note' | 'imageKey'> = { id: '', name: '' }

export function TemplateEditDialog() {
  useTranslation()
  const id = useTemplateEdit((s) => s.id)
  const kind = useTemplateEdit((s) => s.kind)
  const draft = useTemplateEdit((s) => s.draft)
  const n = useTemplateEdit((s) => s.n)
  const section = useLibrary((s) => (id && kind === 'section' ? s.sectionTemplates.find((x) => x.id === id) : undefined))
  const character = useLibrary((s) => (id && kind === 'character' ? s.characterTemplates.find((x) => x.id === id) : undefined))
  const target: Target | null = draft ? { kind: 'new', draft } : section ? { kind: 'section', t: section } : character ? { kind: 'character', t: character } : null
  const [shown, setShown] = useState(target)
  if (target && subject(target) !== subject(shown)) setShown(target)
  return shown && <EditForm key={n} target={shown} open={!!target} />
}

type Img = { kind: 'keep' } | { kind: 'none' } | { kind: 'new'; blob: Blob; url: string }

function EditForm({ target, open }: { target: Target; open: boolean }) {
  useTranslation()
  const isNew = target.kind === 'new'
  const t = target.kind === 'new' ? BLANK : target.t
  const isChar = target.kind !== 'section'
  const [name, setName] = useState(t.name)
  const [folder, setFolder] = useState(target.kind === 'section' ? target.t.folder : target.kind === 'new' ? target.draft.work : (target.t.work ?? ''))
  const [note, setNote] = useState(t.note ?? '')
  const [img, setImg] = useState<Img>(t.imageKey ? { kind: 'keep' } : { kind: 'none' })
  const [preparing, setPreparing] = useState<Promise<Blob | null> | null>(null)
  const [gender, setGender] = useState<GenderValue>({ gender: 'other' })
  const [positive, setPositive] = useState('')
  const [negative, setNegative] = useState('')
  const [initial] = useState(() => ({ name, folder, note, img: img.kind, gender }))
  const dirty = !!preparing || name !== initial.name || folder !== initial.folder || note !== initial.note || img.kind !== initial.img || !sameGender(gender, initial.gender) || positive !== '' || negative !== ''
  const read = useRef<GenderValue>({ gender: 'other' })
  const genderDefs = useGenderOptions()
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const file = useRef<HTMLInputElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const saving = useRef(false)
  const templates = useLibrary((s) => s.sectionTemplates)
  const characters = useLibrary((s) => s.characterTemplates)
  const charsReady = useCharWorks()
  const works = useMemo(() => knownWorks(characters, []), [characters])
  const clash = name.trim() ? nameTaken<{ id: string; name: string }>(isChar ? characters : templates, name, (x) => x.name, isNew ? undefined : t.id) : undefined
  const draftPrompt = useMemo(() => (isNew ? [{ id: 'd', name: '', color: 'slate' as const, muted: false, chips: parsePrompt(positive).map(toChip) }] : []), [isNew, positive])
  const suggestions = (!charsReady ? [] : target.kind === 'character' ? workSuggestions(target.t, WORK_CTX) : isNew ? workSuggestions({ prompt: draftPrompt }, WORK_CTX) : [])
  const onPositive = (text: string) => {
    setPositive(text)
    const g = genderValueOfPrompt(text, genderDefs)
    if (sameGender(g, read.current)) return
    read.current = g
    if (g.gender !== 'other') setGender(g)
  }
  const folders = useMemo(() => {
    const all = new Set<string>()
    for (const x of templates) {
      const parts = x.folder.split('/').filter(Boolean)
      parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')))
    }
    return [...all].sort((a, b) => a.localeCompare(b, 'zh'))
  }, [templates])

  const newUrl = img.kind === 'new' ? img.url : null
  useEffect(() => () => void (newUrl && URL.revokeObjectURL(newUrl)), [newUrl])

  useEffect(() => {
    if (!preparing || !open) return
    let current = true
    void preparing.then((blob) => {
      if (!current) return
      if (blob) setImg({ kind: 'new', blob, url: URL.createObjectURL(blob) })
      else toast.error(tr('editor.templateEdit.cannotReadThisImage'))
      setPreparing(null)
    })
    return () => { current = false }
  }, [preparing, open])

  const take = (f: File | undefined) => {
    if (!f || saving.current) return
    if (!f.type.startsWith('image/')) return void toast.error(tr('editor.templateEdit.notAnImageFile'))
    setPreparing(prepareImage(f).catch(() => null))
  }

  const create = (draft: Draft, imageKey: string | undefined) => {
    closeTemplateEdit()
    const lib = useLibrary.getState()
    const color = nextCharColor(lib.characterTemplates.map((x) => x.color))
    const tpl = lib.saveCharacterTemplate(templateFromPrompt({ name, gender, positive, negative, color, note, work: folder, imageKey }))
    const undo = captureUndo(() => useLibrary.getState().characterTemplates.find((x) => x.id === tpl.id), () => lib.removeCharacterTemplate(tpl.id))
    draft.onCreated?.(tpl)
    toast(tr('editor.templateEdit.createdCharacterTemplate', { v0: tpl.name }), { action: { label: tr('common.undo'), onClick: undo } })
  }

  const save = async () => {
    if (saving.current || clash || (isNew && !name.trim())) return
    saving.current = true
    let imageKey: string | undefined
    try {
      const blob = preparing ? await preparing : img.kind === 'new' ? img.blob : undefined
      if (blob === null) return
      imageKey = blob ? await saveTemplateImage(blob) : img.kind === 'keep' ? t.imageKey : undefined
    } catch {
      return void toast.error(tr('editor.templateEdit.cannotSaveTemplateImage'))
    } finally {
      saving.current = false
    }
    if (target.kind === 'new') return create(target.draft, imageKey)
    const common = { name: name.trim() || t.name, note: note.trim() || undefined, imageKey }
    closeTemplateEdit()
    if (common.name === t.name && common.note === t.note && common.imageKey === t.imageKey) {
      if (target.kind === 'section' ? folder === target.t.folder : (folder.trim() || undefined) === (target.t.work?.trim() || undefined)) return
    }
    const lib = useLibrary.getState()
    if (target.kind === 'section') {
      const old = lib.updateSectionTemplate(t.id, { ...common, folder })
      if (!old) return
      const undo = captureUndo(() => useLibrary.getState().sectionTemplates.find((x) => x.id === t.id), () => lib.putSectionTemplate(old))
      toast(tr('editor.templateEdit.savedBlockTemplate', { name: common.name }), { action: { label: tr('common.undo'), onClick: undo } })
    } else {
      const old = lib.updateCharacterTemplate(t.id, { ...common, work: folder.trim() || undefined })
      if (!old) return
      const undo = captureUndo(() => useLibrary.getState().characterTemplates.find((x) => x.id === t.id), () => lib.putCharacterTemplate(old))
      toast(tr('editor.templateEdit.savedCharacterTemplate', { name: common.name }), { action: { label: tr('common.undo'), onClick: undo } })
    }
  }

  const requestClose = async () => {
    if (saving.current) return
    if (!dirty) return closeTemplateEdit()
    const title = name.trim() || t.name || tr('editor.templateEdit.newCharacterTemplate')
    const choice = await confirmSave(title, tr('storage.discardTemplateChanges'))
    if (choice === 'save') await save()
    if (choice === 'discard') closeTemplateEdit()
  }

  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const drag = {
    onDragEnter: (e: DragEvent) => {
      if (!files(e)) return
      depth.current++
      setOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!files(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (!depth.current) setOver(false)
    },
    onDragOver: (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDrop: (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      depth.current = 0
      setOver(false)
      void take([...e.dataTransfer.files].find((f) => f.type.startsWith('image/')) ?? e.dataTransfer.files[0])
    },
  }
  const onPaste = (e: ClipboardEvent) => {
    const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/'))
    if (!f) return
    const inText = (e.target as HTMLElement).closest('input, textarea')
    if (inText && e.clipboardData.getData('text/plain')) return
    e.preventDefault()
    void take(f)
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.defaultPrevented) return
    const field = (e.target as HTMLElement).tagName
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (field === 'INPUT' || e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void save()
    }
  }

  const hasImg = img.kind !== 'none'
  const content = (
    <DialogContent
      className="w-[600px] max-w-[calc(100%-2rem)] gap-0 overflow-hidden rounded-xl bg-work p-0 text-ink-1 shadow-(--shadow-pop) ring-line sm:max-w-[calc(100%-2rem)]"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        nameRef.current?.focus()
      }}
      onPaste={onPaste}
      onPointerDownOutside={(e) => { if (dirty) e.preventDefault() }}
      onKeyDown={onKeyDown}
      data-own-drop=""
      data-testid="template-edit"
      {...drag}
    >
      <header className="flex items-center py-3 pr-11 pl-4">
        <DialogTitle className="text-[13px] font-semibold">{isNew ? tr('editor.templateEdit.newCharacterTemplate') : isChar ? tr('editor.templateEdit.editCharacterTemplate') : tr('editor.templateEdit.editBlockTemplate')}</DialogTitle>
        <DialogDescription className="sr-only">{isNew ? tr('editor.templateEdit.nameGenderWorkPositiveAndNegativePrompts') : isChar ? tr('editor.templateEdit.nameWorkNotesAndImage') : tr('editor.templateEdit.nameFolderNotesAndImage')}</DialogDescription>
      </header>
      <div className="flex gap-4 px-4 pt-1 pb-4">
        <div className="flex w-[200px] shrink-0 flex-col gap-1.5">
          {hasImg ? (
            <div className={cn('tpl-drop group/img relative overflow-hidden rounded-lg', over && 'tpl-drop-over')} data-testid="template-edit-image">
              {img.kind === 'new' ? (
                <img src={img.url} alt="" className="block h-[267px] w-full object-cover" style={{ objectPosition: '50% 30%' }} />
              ) : (
                <TemplateImage imageKey={t.imageKey} className="h-[267px] w-full" />
              )}
              <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1.5 bg-gradient-to-t from-black/50 to-transparent px-2 pt-7 pb-2 opacity-0 transition-opacity duration-(--dur) group-hover/img:opacity-100 group-focus-within/img:opacity-100">
                <button type="button" className="tpl-img-btn" onClick={() => file.current?.click()} data-testid="template-edit-replace">
                  <Icon icon={Exchange01Icon} size={14} />
                  {tr('settings.change')}</button>
                <button type="button" className="tpl-img-btn" onClick={() => {
                  if (saving.current) return
                  setPreparing(null)
                  setImg({ kind: 'none' })
                }} aria-label={tr('editor.templateEdit.removeImage')} data-testid="template-edit-remove">
                  <Icon icon={Delete02Icon} size={14} />
                  {tr('editor.templateEdit.remove')}</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className={cn('tpl-drop tpl-drop-empty grid h-[267px] w-full place-items-center rounded-lg text-center', over && 'tpl-drop-over')}
              onClick={() => file.current?.click()}
              data-testid="template-edit-drop"
            >
              <span className="flex flex-col items-center gap-1.5 text-[12px] leading-relaxed text-ink-2">
                <Icon icon={ImageUpload01Icon} size={20} className="text-ink-3" />
                <span>
                  {tr('editor.templateEdit.dropAnImageOrPasteWithCtrl')}<br />
                  {tr('editor.templateEdit.or')}<span className="text-ink-2 underline underline-offset-2">{tr('editor.templateEdit.clickToChooseAFile')}</span>
                </span>
              </span>
            </button>
          )}
          <p className="text-[11px] leading-relaxed text-ink-2">{hasImg ? tr('editor.templateEdit.dropOrPasteWithCtrlVTo') : ''}{tr('editor.templateEdit.resizeToAMaximumEdgeOf1024')}</p>
          <input
            ref={file}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              void take(e.target.files?.[0])
              e.target.value = ''
            }}
            data-testid="template-edit-file"
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[12px] font-medium text-ink-2">{tr('settings.name')}</span>
              <Input
                ref={nameRef}
                className={cn('h-7 text-[13px] md:text-[13px]', clash && 'border-danger focus-visible:border-danger')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                aria-invalid={clash ? true : undefined}
                data-testid="template-edit-name"
              />
            </label>
            {isNew && (
              <div className="flex shrink-0 flex-col gap-1">
                <span className="text-[12px] font-medium text-ink-2">{tr('editor.templateEdit.gender')}</span>
                <GenderSelect value={gender} onChange={setGender} variant="field" testId="template-edit-gender" />
              </div>
            )}
          </div>
          <AnimatePresence initial={false}>
            {clash && (
              <motion.span
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
                className="-mt-2 overflow-hidden"
              >
                <span className="block truncate pt-0.5 text-[12px] text-danger" data-testid="template-edit-clash">
                  {tr('editor.templateEdit.anExisting')}{isChar ? tr('settings.characters') : tr('editor.templateEdit.block')}{tr('editor.templateEdit.templateIsNamed')}{clash.name}」
                </span>
              </motion.span>
            )}
          </AnimatePresence>
          <div className="flex flex-col gap-1">
            <span className="text-[12px] font-medium text-ink-2">{isChar ? tr('editor.templateEdit.work') : tr('editor.templateEdit.folder')}</span>
            {isChar ? (
              <WorkPicker value={folder} onChange={setFolder} works={works} suggestions={suggestions} variant="field" testId="template-edit-work" />
            ) : (
              <FolderPicker value={folder} onChange={setFolder} folders={folders} />
            )}
          </div>
          {isNew && (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-ink-2">{tr('editor.templateEdit.positive')}</span>
                <Textarea
                  className="max-h-[148px] min-h-[72px] text-[13px] leading-[1.55] md:text-[13px]"
                  value={positive}
                  placeholder={tr('editor.templateEdit.enterOrPasteACommaSeparatedPrompt')}
                  spellCheck={false}
                  onChange={(e) => onPositive(e.target.value)}
                  data-testid="template-edit-prompt"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[12px] font-medium text-ink-2">{tr('storage.negative')}</span>
                <Textarea
                  className="max-h-[96px] min-h-[52px] text-[13px] leading-[1.55] md:text-[13px]"
                  value={negative}
                  placeholder={tr('editor.templateEdit.enterOrPasteACommaSeparatedPrompt')}
                  spellCheck={false}
                  onChange={(e) => setNegative(e.target.value)}
                  data-testid="template-edit-uc"
                />
              </label>
            </>
          )}
          <label className="flex flex-1 flex-col gap-1">
            <span className="text-[12px] font-medium text-ink-2">{tr('editor.templateEdit.notes')}</span>
            <Textarea
              className={cn('flex-1 text-[13px] leading-[1.55] md:text-[13px]', isNew ? 'min-h-[52px]' : 'min-h-[84px]')}
              value={note}
              placeholder={isChar ? tr('editor.templateEdit.usageAndMultiCharacterNotesCopiedTo') : tr('editor.templateEdit.usageAndWeightCombinationsCopiedToThe')}
              onChange={(e) => setNote(e.target.value)}
              data-testid="template-edit-note"
            />
          </label>
        </div>
      </div>
      <footer className="flex items-center gap-2 border-t border-line py-2.5 pr-3.5 pl-4">
        <span className="flex-1 text-[12px] text-ink-2" data-testid="template-edit-footnote">
          {isNew
            ? tr('editor.templateEdit.editBlocksAndColorsInTheEditor')
            : isChar
              ? tr('editor.templateEdit.editBlocksGenderAndColorsInThe')
              : tr('editor.templateEdit.editTagsInTheEditorThenClick')}
        </span>
        <Button variant="outline" size="lg" onClick={() => { if (!saving.current) closeTemplateEdit() }} data-testid="template-edit-cancel">
          {tr('common.cancel')}</Button>
        <Button size="lg" className="px-3 font-semibold" disabled={(isNew && !name.trim()) || !!clash} onClick={() => void save()} data-testid="template-edit-save">
          {isNew ? tr('editor.templateEdit.create') : tr('common.save')}
        </Button>
      </footer>
    </DialogContent>
  )
  return <Dialog open={open} onOpenChange={(next) => { if (!next) void requestClose() }}>{content}</Dialog>
}

export function FolderPicker({ value, onChange, folders }: { value: string; onChange: (v: string) => void; folders: string[] }) {
  useTranslation()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const list = value && !folders.includes(value) ? [...folders, value].sort((a, b) => a.localeCompare(b, 'zh')) : folders
  const typed = normFolder(q)
  const pick = (f: string) => {
    onChange(f)
    setOpen(false)
    setQ('')
  }
  const tick = (on: boolean) => <Icon icon={Tick02Icon} size={14} className={cn('ml-auto shrink-0 text-ink-2', !on && 'invisible')} />
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setQ('')
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="outline" role="combobox" aria-expanded={open} className="h-7 w-full justify-between px-2.5 text-[13px] font-normal" data-testid="template-edit-folder">
          <span className="flex min-w-0 items-center gap-1.5">
            <Icon icon={Folder01Icon} size={14} className="shrink-0 text-ink-2" />
            <span className={cn('truncate', !value && 'text-ink-3')} data-testid="template-edit-folder-value">
              {value || tr('editor.templateEdit.rootFolder')}
            </span>
          </span>
          <Icon icon={ArrowDown01Icon} size={14} className="shrink-0 text-ink-2" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-(--radix-popover-trigger-width) p-0" data-testid="template-edit-folder-menu">
        <Command {...pickerCommand(value, tr('editor.templateEdit.rootFolder'))}>
          <CommandInput placeholder={tr('editor.templateEdit.searchOrEnterANewFolderName')} value={q} onValueChange={setQ} data-testid="template-edit-folder-search" />
          <CommandList className="max-h-60">
            <CommandGroup>
              <CommandItem value={tr('editor.templateEdit.rootFolder')} onSelect={() => pick('')} data-testid="template-edit-folder-option">
                <span className="text-ink-2">{tr('editor.templateEdit.rootFolder')}</span>
                {tick(value === '')}
              </CommandItem>
              {list.map((f) => {
                const depth = f.split('/').length - 1
                return (
                  <CommandItem key={f} value={pickerOption(f)} onSelect={() => pick(f)} data-testid="template-edit-folder-option" data-path={f}>
                    <span className="flex min-w-0 items-center gap-1.5" style={q ? undefined : { paddingLeft: depth * 14 }}>
                      <Icon icon={Folder01Icon} size={14} className="shrink-0 text-ink-2" />
                      <span className="truncate">{q ? f : f.slice(f.lastIndexOf('/') + 1)}</span>
                    </span>
                    {tick(value === f)}
                  </CommandItem>
                )
              })}
            </CommandGroup>
            {typed && !list.includes(typed) && (
              <CommandGroup forceMount>
                <CommandItem forceMount value={tr('editor.templateEdit.create2') + typed} onSelect={() => pick(typed)} data-testid="template-edit-folder-create">
                  <Icon icon={FolderAddIcon} size={14} className="shrink-0 text-ink-2" />
                  <span className="truncate">
                    {tr('editor.templateEdit.createFolder')}<b className="font-medium">{typed}</b>」
                  </span>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
