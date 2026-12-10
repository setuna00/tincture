import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { FileAddIcon, FileImportIcon, ImageUpload01Icon } from '@hugeicons/core-free-icons'
import { PAGES } from '@/components/app-rail'
import { ChipFace, chipAttrs } from '@/components/editor/chip-face'
import { QUALITY_LABEL, UC_LABEL, sectionTint, sectionVars } from '@/components/editor/labels'
import { GenderIcon } from '@/components/gender'
import { useGenderOptions } from '@/lib/use-gender-options'
import { Icon } from '@/components/icon'
import { Seg } from '@/components/seg'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tip } from '@/components/tip'
import { genderLabel, takeGender } from '@/lib/gender'
import { parsePrompt, toChip } from '@/lib/nai'
import {
  IMPORT_TYPES,
  SAMPLER_NAMES,
  buildImportedDoc,
  defaultPicks,
  importItems,
  importSections,
  takeNsfw,
  type ImportItem,
  type ImportType,
  type ParsedNaiImage,
} from '@/lib/nai-image'
import { findAiJson } from '@/lib/ai-doc'
import { goToPage, goToEditorIfNeeded, readPage } from '@/lib/route'
import { pasteAiReply, pasteImports, type OpenDialog } from '@/lib/paste-import'
import { notAiReply, importAiFile, importAiText, isJsonFile, useAiImport } from '@/store/ai-import'
import { closeImport, importImageFiles, isImage, useImport, type PendingImport } from '@/store/import'
import { askImageFiles, intakeRefFiles, useIntake } from '@/store/intake'
import { refFilesIn } from '@/store/ref-files'
import { ImageIntake } from '@/components/image-intake'
import { TemplateCardImport } from '@/components/template-card-import'
import { importToGallery } from '@/store/gallery'
import { newDocSettings, usePrefs } from '@/store/prefs'
import { undoIfUnchanged } from '@/store/doc'
import { getDocStore, useTabs } from '@/store/tabs'
import { useUi } from '@/store/ui'
import type { Chip } from '@/types'
import { isV5FullMedium, maxCharacters, modelName } from '@/lib/nai-models'

export function NaiImportHost() {
  useTranslation()
  usePasteImport()
  return (
    <>
      <DropOverlay />
      <ImageIntake />
      <TemplateCardImport />
      <ImportDialog />
    </>
  )
}

function DropOverlay() {
  useTranslation()
  const [show, setShow] = useState(false)
  const [kind, setKind] = useState<DropKind>('image')
  useEffect(() => {
    let depth = 0
    let internal = false
    const external = (e: DragEvent) => !internal && !!e.dataTransfer?.types.includes('Files')
    const owner = () => document.querySelector('[data-own-drop]')
    const onStart = () => void (internal = true)
    const onEnd = () => void (internal = false)
    const onEnter = (e: DragEvent) => {
      if (!external(e) || owner()) return
      depth++
      setKind(dropKind([...e.dataTransfer!.items].filter((i) => i.kind === 'file')))
      setShow(true)
    }
    const onLeave = (e: DragEvent) => {
      if (!external(e) || owner()) return
      depth = Math.max(0, depth - 1)
      if (!depth) setShow(false)
    }
    const onOver = (e: DragEvent) => {
      if (!external(e)) return
      e.preventDefault()
      const own = owner()
      if (!own) e.dataTransfer!.dropEffect = 'copy'
      else if (!own.contains(e.target as Node)) e.dataTransfer!.dropEffect = 'none'
    }
    const onDrop = (e: DragEvent) => {
      if (!external(e)) return
      e.preventDefault()
      depth = 0
      setShow(false)
      if (owner()) return
      const files = [...e.dataTransfer!.files]
      const refs = refFilesIn(files)
      if (refs.vibes.length || refs.zip) {
        if (openDialog() !== 'none') return
        return void intakeRefFiles(refs.vibes, refs.zip)
      }
      if (files[0] && isJsonFile(files[0])) {
        if (openDialog() === 'other') return
        if (readPage(PAGES) !== 'editor') goToPage('editor')
        return void importAiFile(files[0])
      }
      if (onGalleryPage() && openDialog() === 'none') return void importToGallery(files)
      void (useImport.getState().open ? importImageFiles(files) : askImageFiles(files))
    }
    const on = [
      ['dragstart', onStart],
      ['dragend', onEnd],
      ['dragenter', onEnter],
      ['dragleave', onLeave],
      ['dragover', onOver],
      ['drop', onDrop],
    ] as const
    for (const [t, f] of on) window.addEventListener(t, f as EventListener)
    return () => {
      for (const [t, f] of on) window.removeEventListener(t, f as EventListener)
    }
  }, [])
  const { icon, title, note } = DROP_TEXT[kind]
  return (
    <div className="imp-drop" data-show={show ? '' : undefined} aria-hidden data-testid="drop-overlay">
      <div className="imp-drop-card">
        <Icon icon={icon} size={26} className="text-ink-2" />
        <span className="text-[13px] font-semibold text-ink-1">{tr(title)}</span>
        <span className="text-[12px] text-ink-2">{tr(note)}</span>
      </div>
    </div>
  )
}

type DropKind = 'newDoc' | 'ai' | 'files' | 'gallery' | 'image'

const DROP_TEXT = {
  newDoc: { icon: FileAddIcon, title: 'editor.naiImport.dropToCreateDocument', note: 'editor.naiImport.opensInTheCurrentTab' },
  ai: { icon: FileImportIcon, title: 'editor.naiImport.dropToImportAiResponse', note: 'editor.naiImport.previewChangesThenSelectWhichToApply' },
  files: { icon: FileImportIcon, title: 'editor.naiImport.dropToImportFiles', note: 'editor.naiImport.vibeTransferFilesAndPreciseReferenceZips' },
  gallery: { icon: ImageUpload01Icon, title: 'editor.naiImport.dropToImportIntoGallery', note: 'editor.naiImport.dropMultipleNaiImagesAtOnce' },
  image: { icon: ImageUpload01Icon, title: 'editor.naiImport.dropToImportImage', note: 'editor.naiImport.chooseHowToUseThisImageAfter' },
} as const

function dropKind(items: DataTransferItem[]): DropKind {
  // A document JSON while a start page is the active tab opens as a new document there.
  if (items.some((i) => i.type === 'application/json')) return onStartTab() ? 'newDoc' : 'ai'
  // Vibe files and ZIPs may have no MIME type during browser drag events.
  if (items.length > 0 && !items.some((i) => i.type.startsWith('image/'))) return 'files'
  return onGalleryPage() ? 'gallery' : 'image'
}

function openDialog(): OpenDialog {
  const n = document.querySelectorAll('[data-slot$=dialog-content][data-state=open]').length
  if (!n) return 'none'
  if (n === 1 && (useImport.getState().open || useIntake.getState().open)) return 'import'
  if (n === 1 && useAiImport.getState().open) return 'ai'
  return 'other'
}

const onGalleryPage = () => readPage(PAGES) === 'gallery'
const onStartTab = () => {
  const { starts, activeId } = useTabs.getState()
  return starts.includes(activeId)
}

/** Listen during window bubbling so React paste handlers can consume template images or prompt text first. */
function usePasteImport() {
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const cd = e.clipboardData
      if (!cd) return
      const text = cd.getData('text/plain')
      const dialog = openDialog()
      if (text && pasteAiReply({ handled: e.defaultPrevented, aiReply: !!findAiJson(text), dialog, onEditor: readPage(PAGES) === 'editor' })) {
        e.preventDefault()
        importAiText(text, tr('editor.naiImport.pastedResponse'))
        return
      }
      if (text && !e.defaultPrevented && dialog === 'ai' && !useAiImport.getState().preview) return useAiImport.setState({ error: notAiReply() })
      const images = [...cd.files].filter(isImage)
      if (!pasteImports({ handled: e.defaultPrevented, hasText: !!text, images: images.length, dialog })) return
      e.preventDefault()
      void (useImport.getState().open ? importImageFiles(images) : askImageFiles(images))
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])
}

function ImportDialog() {
  useTranslation()
  const { pending, open } = useImport()
  return (
    <Dialog open={open && !!pending} onOpenChange={(o) => !o && closeImport()}>
      {pending && <ImportForm key={pending.url} p={pending} />}
    </Dialog>
  )
}

type Items = Record<ImportType, ImportItem[]>
const typeOf = (items: Items, it: ImportItem) => (Object.keys(items) as ImportType[]).find((t) => items[t].includes(it))!

const UC_TINT: CSSProperties = { color: 'oklch(var(--section-tint-l) 0.12 var(--hue-uc))' }
const shortSource = (s: string) => s.replace(/^NovelAI Diffusion\s*/i, '').replace(/\s*[0-9A-F]{8}$/i, '') || s

function ImportForm({ p: { file, url, parsed } }: { p: PendingImport }) {
  useTranslation()
  const items = useMemo(() => importItems(parsed), [parsed])
  const [picks, setPicks] = useState(() => defaultPicks(parsed))
  const [hover, setHover] = useState<ImportType | null>(null)
  const isStart = useTabs((s) => s.starts.includes(s.activeId))
  const [target, setTarget] = useState<'new' | 'current'>('new')
  const [append, setAppend] = useState(false)
  const exts = useGenderOptions()
  const nsfwOn = usePrefs((p) => p.nsfw !== 'off')
  const leadNsfw = useMemo(() => nsfwOn && takeNsfw(importSections(parsed.prompt)).nsfw, [nsfwOn, parsed])
  const toCurrent = !isStart && target === 'current'
  const contentRef = useRef<HTMLDivElement>(null)

  const toggle = (it: ImportItem, on: boolean) =>
    setPicks((s) => {
      const n = new Set(s)
      if (on) n.add(it)
      else n.delete(it)
      return n
    })
  const typeState = (t: ImportType) => {
    const n = items[t].filter((it) => picks.has(it)).length
    return n === 0 ? false : n === items[t].length ? true : ('indeterminate' as const)
  }
  const toggleType = (t: ImportType) => {
    const on = typeState(t) !== true
    setPicks((s) => {
      const n = new Set(s)
      for (const it of items[t]) if (on) n.add(it)
      else n.delete(it)
      return n
    })
  }
  const itemProps = (it: ImportItem) => ({ on: picks.has(it), hl: hover !== null && hover === typeOf(items, it), onChange: (v: boolean) => toggle(it, v), testId: it })

  const charPicked = items.chars.filter((it) => picks.has(it)).length
  const summary = useSummary(picks, items, toCurrent, append, charPicked)

  const doImport = () => {
    // The dialog remains mounted during fade-out; reject repeat submissions to avoid importing the same data twice.
    if (!picks.size || !useImport.getState().open) return
    const tabs = useTabs.getState()
    const store = toCurrent ? getDocStore(tabs.activeId) : null
    const { doc, dropped } = buildImportedDoc(parsed, picks, { base: store?.getState().doc ?? null, appendChars: append, genders: exts, nsfw: nsfwOn }, newDocSettings())
    useUi.getState().blur()
    if (store) {
      const before = store.getState().doc
      store.getState().replaceDoc(doc)
      // If later edits exist, restore through a new undo step so those edits remain recoverable.
      const undoImport = () => undoIfUnchanged(store, doc, () => store.getState().replaceDoc(before))
      toast(tr('editor.naiImport.importedImageMetadataIntoTheCurrentDocument'), { action: { label: tr('common.undo'), onClick: undoImport } })
    } else {
      tabs.openInTab(isStart ? tabs.activeId : tabs.newTab(), doc)
    }
    if (dropped) toast(tr('editor.naiImport.characterLimitExceededCharactersWereNotImported', { v0: maxCharacters(doc.settings.model), v1: dropped }))
    goToEditorIfNeeded()
    closeImport()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    const el = e.target as HTMLElement
    if (el.closest('button:not([role=checkbox])')) return
    e.preventDefault()
    doImport()
  }

  const { gen } = parsed
  const charRow = parsed.characters.length > 0

  return (
    <DialogContent
      ref={contentRef}
      className="grid max-h-[calc(100dvh-64px)] w-[900px] max-w-[calc(100%-2rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-xl bg-work p-0 text-ink-1 shadow-(--shadow-pop) ring-line sm:max-w-[calc(100%-2rem)]"
      onOpenAutoFocus={(e) => {
        e.preventDefault()
        contentRef.current?.focus()
      }}
      onKeyDown={onKeyDown}
      data-testid="import-dialog"
    >
      <header className="flex items-center gap-2.5 py-3 pr-11 pl-4">
        <DialogTitle className="shrink-0 text-[13px] font-semibold">{tr('start.importImage')}</DialogTitle>
        <Tip label={file.name}>
          <span className="min-w-0 truncate text-[12px] text-ink-2">
            {file.name}
          </span>
        </Tip>
        <DialogDescription className="sr-only">{tr('editor.naiImport.selectContentToImport')}</DialogDescription>
      </header>

      <div>
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3" data-testid="import-types">
          <span className="mr-1 text-[12px] text-ink-2">{tr('editor.naiImport.importContent')}</span>
          {IMPORT_TYPES.map(({ type, label }) => {
            const st = typeState(type)
            const total = items[type].length
            const n = items[type].filter((it) => picks.has(it)).length
            return (
              <Tip key={type} label={total ? undefined : type === 'settings' ? tr('editor.naiImport.parametersAreSupportedOnlyForV4And') : tr('editor.naiImport.thisImageDoesNotContainThisItem')}>
                <label
                  className="imp-type"
                  data-hover={hover === type ? '' : undefined}
                  data-disabled={total ? undefined : ''}
                  onPointerEnter={() => total && setHover(type)}
                  onPointerLeave={() => setHover(null)}
                  data-testid={`import-type-${type}`}
                  data-state={st === 'indeterminate' ? 'mixed' : st ? 'on' : 'off'}
                >
                  <Checkbox checked={st} disabled={!total} onCheckedChange={() => toggleType(type)} />
                  {label}
                  {st === 'indeterminate' && (
                    <span className="text-[11px] text-ink-2">
                      {n}/{total}
                    </span>
                  )}
                </label>
              </Tip>
            )
          })}
        </div>
        {!parsed.v4 && (
          <p className="px-4 pb-2.5 text-[12px] text-ink-2" data-testid="import-not-v5">
            {tr('editor.naiImport.thisImageWasGeneratedBy')}{shortSource(parsed.source) || tr('editor.naiImport.aLegacyModel')}{tr('editor.naiImport.positiveNegativeAndCharacterPromptsAreImported')}</p>
        )}
      </div>

      <ScrollArea className="min-h-0 border-y border-line">
        <div className="grid grid-cols-[224px_minmax(0,1fr)]">
          <aside className="flex flex-col gap-3 border-r border-line bg-shell p-3.5">
            <Thumb url={url} parsed={parsed} />
            <div className="flex flex-col gap-0.5" data-testid="import-params">
              {items.settings.length > 0 && <div className="mt-0.5 mb-1 text-[11px] font-semibold text-ink-2">{tr('editor.naiImport.parameters')}</div>}
              {items.settings.includes('model') && <ParamRow {...itemProps('model')} label={tr('common.model')} value={parsed.model === 'v5-full' ? `V5 Full · ${isV5FullMedium(parsed) ? 'Medium' : 'High'}` : modelName(parsed.model)} />}
              {items.settings.includes('size') && <ParamRow {...itemProps('size')} label={tr('parameters.size')} value={`${gen.width}×${gen.height}`} mono />}
              {items.settings.includes('steps') && <ParamRow {...itemProps('steps')} label={tr('parameters.steps')} value={gen.steps} mono />}
              {items.settings.includes('scale') && <ParamRow {...itemProps('scale')} label={tr('parameters.guidance')} value={gen.scale} mono />}
              {items.settings.includes('rescale') && <ParamRow {...itemProps('rescale')} label="Rescale" value={gen.cfgRescale} mono />}
              {items.settings.includes('sampler') && <ParamRow {...itemProps('sampler')} label={tr('parameters.sampler')} value={SAMPLER_NAMES[gen.sampler] ?? gen.sampler} />}
              {items.settings.includes('noise') && <ParamRow {...itemProps('noise')} label={tr('parameters.noiseSchedule')} value={parsed.noise} mono />}
              {items.settings.includes('variety') && <ParamRow {...itemProps('variety')} label="Variety+" value={parsed.variety ? tr('editor.naiImport.on') : tr('editor.naiImport.off')} />}
              {items.seed.length > 0 && <ParamRow {...itemProps('seed')} label="Seed" value={gen.seed} mono />}
            </div>
          </aside>

          <div className="flex min-w-0 flex-col gap-4 px-4 py-3.5">
            <section>
              <div className="mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="text-[13px] font-semibold">{tr('editor.naiImport.positive')}</span>
                <Item {...itemProps('prompt')} label={tr('editor.naiImport.text')} value={countLabel(parsed.prompt, leadNsfw ? 1 : 0)} />
                {items.settings.includes('mode') && <Item {...itemProps('mode')} label={tr('parameters.mode')} value={parsed.mode === 'furry' ? 'Furry' : 'Anime'} />}
                {items.settings.includes('quality') && <Item {...itemProps('quality')} label={tr('parameters.quality')} value={QUALITY_LABEL[parsed.quality] + (parsed.transparent ? tr('editor.naiImport.transparentBg') : '')} />}
              </div>
              <Dim on={picks.has('prompt')} hl={hover === 'prompt'}>
                <Preview text={parsed.prompt} drop={leadNsfw ? 1 : 0} testId="import-preview-prompt" />
              </Dim>
              {parsed.stripped.mode && <Stripped what={tr('editor.naiImport.furryModeRemovedFromTheStart')} text={parsed.stripped.mode} />}
              {leadNsfw && <Stripped what={tr('editor.naiImport.nsfwRemovedFromTheStart')} text="nsfw" />}
              {parsed.stripped.quality && <Stripped what={tr('editor.naiImport.qualityRemovedFromTheEnd', { v0: QUALITY_LABEL[parsed.quality], v1: parsed.transparent ? tr('editor.naiImport.transparentSuffix') : '' })} text={parsed.stripped.quality} />}
            </section>

            <section>
              <div className="mb-1.5 flex flex-wrap items-center gap-x-3.5 gap-y-1">
                <span className="text-[13px] font-semibold" style={UC_TINT}>
                  {tr('storage.negative')}</span>
                <Item {...itemProps('uc')} label={tr('editor.naiImport.text')} value={countLabel(parsed.uc)} />
                {items.uc.includes('ucPreset') && <Item {...itemProps('ucPreset')} label={tr('parameters.ucPreset')} value={UC_LABEL[parsed.ucPreset]} />}
              </div>
              {parsed.uc.trim() && (
                <Dim on={picks.has('uc')} hl={hover === 'uc'}>
                  <Preview text={parsed.uc} testId="import-preview-uc" />
                </Dim>
              )}
              {parsed.stripped.uc && <Stripped what={tr('editor.naiImport.ucPresetRemovedFromTheStart', { v0: UC_LABEL[parsed.ucPreset] })} text={parsed.stripped.uc} />}
            </section>

            {charRow && (
              <section>
                <div className="mb-2 flex flex-wrap items-center gap-x-3.5 gap-y-1">
                  <span className="text-[13px] font-semibold">{tr('settings.characters')}</span>
                  {items.settings.includes('coords') && <Item {...itemProps('coords')} label={tr('parameters.position')} value={parsed.useCoords ? 'Custom' : "AI's Choice"} />}
                  {toCurrent && charPicked > 0 && (
                    <Seg value={append ? 'append' : 'replace'} onChange={(v) => setAppend(v === 'append')} options={{ replace: tr('editor.naiImport.replace'), append: tr('editor.naiImport.append') }} testId="import-append" />
                  )}
                </div>
                <div className="flex flex-col gap-1.5">
                  {parsed.characters.map((ch, i) => {
                    const it = `char:${i}` as const
                    const { on, hl, onChange } = itemProps(it)
                    // NovelAI metadata has no gender field; infer it from leading girl/boy tags and remove the inferred prefix from the preview.
                    const g = takeGender(importSections(ch.prompt), exts)
                    return (
                      <div key={i} className="imp-hl flex items-start gap-2 rounded-lg" data-hl={hl ? '' : undefined} data-testid="import-char">
                        <label className="flex shrink-0 items-center gap-1.5 pt-1.5 pl-0.5">
                          <Checkbox checked={on} onCheckedChange={(v) => onChange(v === true)} data-testid={`import-item-${it}`} />
                          <span className="imp-badge">{i + 1}</span>
                          <GenderIcon gender={g.gender} extra={g.genderExtra} size={14} />
                        </label>
                        <div className="imp-dim flex min-w-0 flex-1 flex-col gap-1" data-off={on ? undefined : ''}>
                          <Preview text={ch.prompt} drop={g.taken.length} />
                          {g.taken.length > 0 && <Stripped what={tr('editor.naiImport.genderRemovedFromTheStart', { v0: genderLabel(g) })} text={g.taken.join(', ')} />}
                          {ch.uc.trim() && <Preview text={ch.uc} uc />}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </ScrollArea>

      <footer className="flex items-center gap-2.5 py-2.5 pr-3.5 pl-4">
        {!isStart && (
          <>
            <span className="text-[12px] text-ink-2">{tr('editor.naiImport.importInto')}</span>
            <Seg value={target} onChange={(v) => setTarget(v as 'new' | 'current')} options={{ new: tr('editor.naiImport.newTab'), current: tr('editor.naiImport.currentDocument') }} testId="import-target" />
          </>
        )}
        <span className="min-w-0 flex-1 truncate text-right text-[12px] text-ink-2" data-testid="import-summary">
          {summary}
        </span>
        <Button variant="outline" size="lg" onClick={closeImport}>
          {tr('common.cancel')}</Button>
        <Button size="lg" className="px-3 font-semibold" disabled={!picks.size} onClick={doImport} data-testid="import-submit">
          {tr('editor.naiImport.import')}<span className="font-mono text-[11px] opacity-60">↵</span>
        </Button>
      </footer>
    </DialogContent>
  )
}

function useSummary(picks: Set<ImportItem>, items: Items, toCurrent: boolean, append: boolean, charPicked: number): ReactNode {
  const activeId = useTabs((s) => s.activeId)
  if (!picks.size) return tr('editor.naiImport.noContentSelected')
  if (!toCurrent) return null
  const doc = getDocStore(activeId).getState().doc
  const parts: ReactNode[] = []
  const blocks = (n: number) => (n ? tr('editor.naiImport.blocks', { count: n }) : '')
  if (picks.has('prompt')) parts.push(<b key="p">{tr('editor.naiImport.positive')}{blocks(doc.base.prompt.length)}</b>)
  if (picks.has('uc')) parts.push(<b key="u">{tr('storage.negative')}{blocks(doc.base.uc.length)}</b>)
  if (picks.has('ucPreset')) parts.push(tr('parameters.ucPreset'))
  if (charPicked && !append && doc.characters.length) parts.push(<b key="c">{doc.characters.length}{tr('editor.naiImport.characters')}</b>)
  const settings = items.settings.filter((it) => picks.has(it)).length
  if (settings) parts.push(tr('editor.naiImport.parameters2', { count: settings }))
  if (picks.has('seed')) parts.push('Seed')
  const out: ReactNode[] = []
  if (parts.length) out.push(tr('editor.naiImport.willReplace'), ...parts.flatMap((x, i) => (i ? [' · ', x] : [x])))
  if (charPicked && append) out.push(out.length ? '；' : '', tr('editor.naiImport.appendCharacters', { count: charPicked }))
  return <span className="[&_b]:font-medium [&_b]:text-ink-1">{out}</span>
}

const countLabel = (text: string, drop = 0) => {
  const n = parsePrompt(text).length - drop
  return n ? tr('editor.naiImport.tags', { count: n }) : tr('editor.naiImport.empty')
}

function Item({ on, hl, onChange, label, value, testId, mono }: { on: boolean; hl: boolean; onChange: (v: boolean) => void; label: string; value: ReactNode; testId: string; mono?: boolean }) {
  useTranslation()
  return (
    <label className="imp-item" data-off={on ? undefined : ''} data-hl={hl ? '' : undefined}>
      <Checkbox checked={on} onCheckedChange={(v) => onChange(v === true)} data-testid={`import-item-${testId}`} />
      <span className="text-ink-2">{label}</span>
      <span className={mono ? 'text-[12px] font-medium' : 'font-medium'}>{value}</span>
    </label>
  )
}

function ParamRow(props: { on: boolean; hl: boolean; onChange: (v: boolean) => void; label: string; value: ReactNode; testId: string; mono?: boolean }) {
  useTranslation()
  return (
    <label className="imp-item imp-param" data-off={props.on ? undefined : ''} data-hl={props.hl ? '' : undefined}>
      <Checkbox checked={props.on} onCheckedChange={(v) => props.onChange(v === true)} data-testid={`import-item-${props.testId}`} />
      <span className="flex-1 text-ink-2">{props.label}</span>
      <span className={`truncate ${props.mono ? 'text-[12px] font-medium' : 'font-medium'}`}>{props.value}</span>
    </label>
  )
}

function Dim({ on, hl, children }: { on: boolean; hl: boolean; children: ReactNode }) {
  useTranslation()
  return (
    <div className="imp-hl rounded-lg" data-hl={hl ? '' : undefined}>
      <div className="imp-dim" data-off={on ? undefined : ''}>
        {children}
      </div>
    </div>
  )
}

function Preview({ text, uc, testId, drop = 0 }: { text: string; uc?: boolean; testId?: string; drop?: number }) {
  useTranslation()
  const chips = useMemo(() => parsePrompt(text).map((c, i): Chip => ({ ...toChip(c), id: `p${i}` })).slice(drop), [text, drop])
  if (!chips.length) return <span className="text-[12px] text-ink-2">{tr('editor.naiImport.empty2')}</span>
  return (
    <div className="imp-sec" style={sectionVars('slate')} data-testid={testId}>
      <div className="imp-sec-h">
        {uc && <span style={UC_TINT}>{tr('editor.naiImport.negative')}</span>}
        <i style={{ background: sectionTint('slate') }} />
        <span style={{ color: sectionTint('slate') }}>{tr('editor.naiImport.import2')}</span>
        <span className="font-normal text-ink-2">{chips.length}</span>
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span key={c.id} className="chip tpl-chip" {...chipAttrs(c)} data-chip-id={undefined}>
            <ChipFace chip={c} />
          </span>
        ))}
      </div>
    </div>
  )
}

function Stripped({ what, text }: { what: string; text: string }) {
  useTranslation()
  return (
    <Tip label={`${what} ${text}`}>
      <p className="mt-1.5 truncate text-[11px] text-ink-2" data-testid="import-stripped">
        {what} <s className="decoration-ink-3/60">{text}</s>
      </p>
    </Tip>
  )
}

function Thumb({ url, parsed }: { url: string; parsed: ParsedNaiImage }) {
  useTranslation()
  const { width: w, height: h } = parsed.gen
  return (
    <div>
      <div className="relative mx-auto overflow-hidden rounded-lg border border-line bg-surface-2" style={{ aspectRatio: `${w} / ${h}`, width: `min(100%, ${Math.round((320 * w) / h)}px)` }}>
        <img src={url} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />
        {parsed.useCoords &&
          parsed.characters.map((c, i) => (
            <span key={i} className="imp-dot" style={{ left: `${c.center.x * 100}%`, top: `${c.center.y * 100}%` }} data-testid="import-dot">
              {i + 1}
            </span>
          ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-ink-2">
        <span className="tabular-nums">
          {w} × {h}
        </span>
        <span>{shortSource(parsed.source)}</span>
      </div>
    </div>
  )
}
