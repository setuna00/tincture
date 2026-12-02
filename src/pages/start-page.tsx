import { PresenceDiv } from '@/components/presence-div'
import { useTranslation } from 'react-i18next'
import { currentLang, t as tr } from '@/i18n'
import { nameTaken } from '@/lib/names'
import { characterLabel } from '@/lib/character-label'
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactElement, type Ref } from 'react'
import { AnimatePresence, useIsPresent } from 'motion/react'
import { toast } from 'sonner'
import { confirmDelete } from '@/store/confirm'
import { Add01Icon, ArrowUpRight01Icon, Delete02Icon, GitForkIcon, Image02Icon, PencilEdit02Icon, Search01Icon } from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import { sectionTint } from '@/components/editor/labels'
import { useAfterMenu } from '@/components/after-menu'
import { Icon } from '@/components/icon'
import { importImageFiles } from '@/store/import'
import { LangText } from '@/components/tag-name'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tip } from '@/components/tip'
import { chipLiteral, exportString } from '@/lib/nai'
import { chipZh } from '@/lib/tagdb'
import { markShown, thumbUrl, wantThumb, wasShown } from '@/lib/thumbs'
import { cn } from '@/lib/utils'
import { allSections } from '@/store/doc'
import { imageBlob, useGen, useShownHistory, type GenImage } from '@/store/gen'
import { isRecentLink, recentViews, useLibrary, type RecentView, type SavedDoc } from '@/store/library'
import { newBlankDoc } from '@/store/new-doc'
import { forkDoc, getDocStore, tabOfSaved, useTabs } from '@/store/tabs'
import type { Doc, SectionColor } from '@/types'

const countChips = (d: Doc) => allSections(d).reduce((n, s) => n + s.chips.length, 0)

function haystack(title: string, doc: Doc) {
  const tags = allSections(doc).flatMap((s) => s.chips.flatMap((c) => [chipLiteral(c), chipZh(c) ?? '']))
  return [title, ...doc.characters.map((c) => c.name), ...tags].join('\n').toLowerCase()
}

function previewZh(doc: Doc) {
  return doc.base.prompt
    .filter((s) => !s.muted)
    .flatMap((s) => s.chips.filter((c) => !c.disabled).map((c) => chipZh(c) ?? chipLiteral(c)))
    .join('，')
}

function relTime(t: number) {
  const d = new Date(t)
  const now = new Date()
  const min = Math.floor((now.getTime() - t) / 60000)
  if (min < 1) return tr('start.justNow')
  if (min < 60) return tr('start.minutesAgo', { count: min })
  const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(now) - day(d)) / 86400000)
  if (days === 0) return tr('start.today', { v0: hm })
  if (days === 1) return tr('start.yesterday', { v0: hm })
  if (d.getFullYear() === now.getFullYear()) return tr('start.monthDay', { v0: d.getMonth() + 1, v1: d.getDate() })
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

const filledSections = (doc: Doc) => doc.base.prompt.filter((s) => s.chips.length)
const characterNames = (doc: Doc) => doc.characters.map((c, i) => currentLang() === 'en' && !c.name.trim() ? tr('parameters.characterFallback', { n: i + 1 }) : characterLabel(doc, c)).join(' · ')

export function StartPage({ tabId }: { tabId: string }) {
  return (
    <ScrollArea className="h-full" data-testid="start-page">
      <StartHome tabId={tabId} />
    </ScrollArea>
  )
}

function useGridColumns(dep: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [columns, setColumns] = useState(1)
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return
    const measure = () => setColumns(getComputedStyle(grid).gridTemplateColumns.split(' ').length)
    const observer = new ResizeObserver(measure)
    observer.observe(grid)
    measure()
    return () => observer.disconnect()
  }, [dep])
  return [ref, columns] as const
}

function StartHome({ tabId }: { tabId: string }) {
  useTranslation()
  const openInTab = useTabs((s) => s.openInTab)
  const docs = useLibrary((s) => s.docs)
  const recent = useLibrary((s) => s.recent)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(-1)
  const [expanded, setExpanded] = useState(false)
  const [recentExpanded, setRecentExpanded] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const resultsId = `start-results-${tabId}`

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const match = (title: string, doc: Doc) => {
    if (!words.length) return true
    const hay = haystack(title, doc)
    return words.every((w) => hay.includes(w))
  }
  const mine = [...docs].sort((a, b) => b.savedAt - a.savedAt).filter((d) => match(d.title, d.doc))
  const views = recentViews(recent, docs)
  const rec = views.filter((v) => match(v.title, v.doc))
  const [gridRef, columns] = useGridColumns(mine.length)
  const [recentRef, recentColumns] = useGridColumns(rec.length)
  const visibleMine = words.length || expanded ? mine : mine.slice(0, columns * 2)
  const visibleRec = words.length || recentExpanded ? rec : rec.slice(0, recentColumns)

  const newBlank = () => openInTab(tabId, newBlankDoc())
  const openSaved = (d: SavedDoc) => {
    const open = tabOfSaved(d.id)
    if (open) useTabs.getState().activate(open)
    else openInTab(tabId, structuredClone(d.doc), d.id)
  }
  const duplicateSaved = (d: SavedDoc) => openInTab(tabId, forkDoc(d.doc, d.id))
  const openRecent = ({ r, saved }: RecentView) => {
    if (isRecentLink(r)) {
      if (saved) openSaved(saved)
    } else {
      const link = saved && !tabOfSaved(saved.id) ? saved.id : undefined
      openInTab(tabId, structuredClone(r.doc), link)
    }
    useLibrary.getState().removeRecent(r.id)
  }
  const removeDoc = async (d: SavedDoc) => {
    const open = tabOfSaved(d.id)
    if (!(await confirmDelete({ title: tr('start.deleteDocumentConfirm', { v0: d.title }), body: open ? tr('start.openTabKept') : null, action: tr('start.deleteDocument') }))) return
    const index = useLibrary.getState().docs.findIndex((x) => x.id === d.id)
    useLibrary.getState().removeDoc(d.id)
    toast(tr('start.documentDeleted', { v0: d.title }), { action: { label: tr('common.undo'), onClick: () => useLibrary.getState().restoreDoc(d, index) } })
  }
  const renameDoc = (d: SavedDoc, title: string) => {
    const next = title.trim()
    if (!next || next === d.title) return
    const clash = nameTaken(useLibrary.getState().docs, next, (x) => x.title, d.id)
    if (clash) return void toast.error(tr('start.documentNameTaken', { v0: clash.title }))
    const apply = (t: string) => {
      useLibrary.getState().renameDoc(d.id, t)
      const open = tabOfSaved(d.id)
      if (open) getDocStore(open).getState().setTitle(t)
    }
    apply(next)
    toast(tr('start.renamed', { v0: next }), { action: { label: tr('common.undo'), onClick: () => apply(d.title) } })
  }

  const results = [...visibleRec.map((r) => () => openRecent(r)), ...visibleMine.map((d) => () => openSaved(d))]
  const resultIds = [...visibleRec.map((v) => `start-recent-${v.r.id}`), ...visibleMine.map((d) => `start-doc-${d.id}`)]
  const cur = results.length ? Math.min(active, results.length - 1) : -1
  const activeResultId = resultIds[cur]
  useEffect(() => {
    if (!activeResultId) return
    listRef.current?.querySelector(`[data-result][id="${CSS.escape(activeResultId)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [activeResultId])
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (q) {
        setQ('')
        setActive(-1)
      } else e.currentTarget.blur()
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && results.length) {
      e.preventDefault()
      setActive(cur < 0 ? (e.key === 'ArrowDown' ? 0 : results.length - 1) : (cur + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (cur >= 0) results[cur]()
      else if (!words.length) newBlank()
    }
  }
  const docCard = (d: SavedDoc, i: number) => (
    <DocCard key={d.id} d={d} active={cur === visibleRec.length + i} onOpen={() => openSaved(d)} onDuplicate={() => duplicateSaved(d)} onRemove={() => void removeDoc(d)} onRename={(title) => renameDoc(d, title)} />
  )
  const recentCard = (v: RecentView, i: number) => <RecentCard key={v.r.id} v={v} active={cur === i} onOpen={() => openRecent(v)} />

  return (
    <div ref={listRef} className="mx-auto flex max-w-4xl flex-col gap-7 px-8 py-8 max-md:px-4">
      <section className="flex flex-col gap-2.5">
        <Heading>{tr('start.new')}</Heading>
        <div className="grid grid-cols-3 gap-2.5 max-md:grid-cols-1">
          <NewTile primary icon={Add01Icon} title={tr('start.new')} note={tr('start.blankDocument')} onClick={newBlank} testId="start-new" />
          <ImportTile />
        </div>
      </section>

      <div className="sr-only" aria-live="polite" data-testid="start-search-status">
        {words.length > 0 && (results.length ? tr('start.resultCount', { count: results.length }) : tr('start.noMatchingDocumentsOrRecords', { v0: q.trim() }))}
      </div>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-3">
          <Heading count={views.length}>{tr('start.recentlyClosed')}</Heading>
          <div className="relative ml-auto w-60 shrink-0 max-sm:w-44">
            <Icon icon={Search01Icon} size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
            <Input
              autoFocus
              className="pl-8"
              placeholder={tr('start.searchDocuments')}
              aria-label={tr('start.searchDocuments')}
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls={resultsId}
              aria-activedescendant={activeResultId}
              value={q}
              onChange={(e) => (setQ(e.target.value), setActive(e.target.value.trim() ? 0 : -1))}
              onKeyDown={onKeyDown}
              data-testid="start-search"
            />
          </div>
        </div>
        <div id={resultsId} role="listbox" aria-label={tr('start.recentAndDocuments')} className="flex flex-col gap-7">
          <section className="flex flex-col gap-2.5" aria-label={tr('start.recentlyClosed')}>
          <ResultGrid gridRef={recentRef} className={RECENT_GRID} testId="start-recent-grid" limit={recentColumns} cards={visibleRec.map(recentCard)} />
          {!rec.length && (
            <p className="text-[12px] text-ink-2">{views.length ? tr('start.noMatchingRecords', { v0: q.trim() }) : tr('start.noRecords')}</p>
          )}
          {!words.length && rec.length > recentColumns && (
            <MoreToggle expanded={recentExpanded} count={rec.length} onClick={() => (setRecentExpanded(!recentExpanded), setActive(-1))} testId="start-recent-toggle" />
          )}
          </section>

          <section className={cn('flex gap-2.5', docs.length ? 'flex-col' : 'items-baseline')}>
            <Heading count={docs.length}>{tr('start.myDocuments')}</Heading>
            <ResultGrid gridRef={gridRef} className={GRID} testId="start-doc-grid" limit={columns * 2} cards={visibleMine.map(docCard)} />
            {!mine.length && (
              <p className="min-w-0 text-[12px] text-ink-2">{docs.length ? tr('start.noMatchingDocuments', { v0: q.trim() }) : tr('start.noDocuments')}</p>
            )}
            {!words.length && mine.length > columns * 2 && (
              <MoreToggle expanded={expanded} count={mine.length} onClick={() => (setExpanded(!expanded), setActive(-1))} testId="start-doc-toggle" />
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function ResultGrid({ gridRef, className, testId, limit, cards }: { gridRef: Ref<HTMLDivElement>; className: string; testId: string; limit: number; cards: ReactElement[] }) {
  const fadeCard = (card: ReactElement) => <PresenceDiv key={card.key} className="grid min-w-0 grid-cols-1">{card}</PresenceDiv>
  return (
    <div ref={gridRef} className={cn(className, 'relative empty:hidden')} data-testid={testId}>
      <AnimatePresence initial={false} mode="popLayout">
        {cards.slice(0, limit).map(fadeCard)}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {cards.length > limit && (
          <PresenceDiv collapse className={cn(className, 'relative col-span-full overflow-hidden')}>
            <AnimatePresence initial={false} propagate>
              {cards.slice(limit).map(fadeCard)}
            </AnimatePresence>
          </PresenceDiv>
        )}
      </AnimatePresence>
    </div>
  )
}

function MoreToggle({ expanded, count, onClick, testId }: { expanded: boolean; count: number; onClick: () => void; testId: string }) {
  useTranslation()
  return (
    <Button variant="link" size="sm" className="h-auto self-start p-0 text-[12px] text-ink-2 underline underline-offset-2" onClick={onClick} data-testid={testId}>
      {expanded ? tr('start.collapse') : tr('start.expandAll', { v0: count })}
    </Button>
  )
}

function ThumbBar({ name, color }: { name: string; color: SectionColor }) {
  return (
    <span className="flex h-[17px] shrink-0 items-center gap-1.5 overflow-hidden rounded-sm border border-line bg-work pr-1.5 text-[11px] whitespace-nowrap text-ink-2">
      <span className="w-[3px] self-stretch" style={{ background: sectionTint(color) }} />
      {name}
    </span>
  )
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5'

function Heading({ children, count }: { children: string; count?: number }) {
  return (
    <h2 className="flex items-baseline gap-1.5 text-[13px] font-semibold text-ink-1">
      {children}
      {count !== undefined && <span className="text-[11px] font-normal text-ink-2">{count}</span>}
    </h2>
  )
}

function ImportTile() {
  useTranslation()
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <NewTile icon={Image02Icon} title={tr('start.importImage')} note={tr('start.importHint')} onClick={() => input.current?.click()} testId="start-import" />
      <input
        ref={input}
        type="file"
        accept="image/png,image/webp,image/jpeg"
        hidden
        onChange={(e) => {
          void importImageFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
        data-testid="start-import-input"
      />
    </>
  )
}

function NewTile({ icon, title, note, primary, onClick, testId }: { icon: IconSvgElement; title: string; note: string; primary?: boolean; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'grid min-w-0 grid-cols-[38px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 rounded-lg border px-3.5 py-3 text-left shadow-(--shadow-card) transition-[background-color,border-color,outline-color] duration-(--dur) outline-2 outline-transparent outline-offset-2 focus-visible:outline-ink-2',
        primary ? 'border-transparent bg-lamp hover:bg-lamp/88' : 'border-line-strong bg-work hover:border-ink-3/60',
      )}
      data-testid={testId}
    >
      <span className={cn('row-span-2 grid size-[38px] place-items-center rounded-lg', primary ? 'bg-white/35 text-lamp-ink' : 'bg-surface-2 text-ink-2')}>
        <Icon icon={icon} size={20} />
      </span>
      <span className={cn('truncate text-[13px] font-semibold', primary ? 'text-lamp-ink' : 'text-ink-1')}>{title}</span>
      <span className={cn('truncate text-[12px]', primary ? 'text-lamp-ink/70' : 'text-ink-2')}>{note}</span>
    </button>
  )
}

function SectionTags({ doc }: { doc: Doc }) {
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-1 text-[12px] text-ink-2">
      {filledSections(doc).map((s) => (
        <span key={s.id} className="inline-flex items-center gap-1.5 data-[muted]:opacity-50" data-muted={s.muted ? '' : undefined}>
          <span className="size-[7px] rounded-[2px]" style={{ background: sectionTint(s.color) }} />
          {s.name}
          <span className="text-[11px] text-ink-2">{s.chips.length}</span>
        </span>
      ))}
    </div>
  )
}

function DocCard({ d: t, active, onOpen, onDuplicate, onRemove, onRename }: { d: SavedDoc; active: boolean; onOpen: () => void; onDuplicate: () => void; onRemove: () => void; onRename: (title: string) => void }) {
  useTranslation()
  const present = useIsPresent()
  const en = exportString(t.doc.base.prompt)
  const [editing, setEditing] = useState(false)
  const menu = useAfterMenu({ refocus: false })
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={editing}>
        <div
          className="group relative flex flex-col gap-1.5 rounded-lg border border-line-strong bg-work px-3.5 py-2.5 shadow-(--shadow-card) transition-[border-color,box-shadow,outline-color] duration-(--dur) hover:border-ink-3/60 outline-2 outline-transparent outline-offset-2 focus-visible:outline-ink-2 data-[active]:outline-(--accent)"
          data-active={active ? '' : undefined}
          data-result={present ? '' : undefined}
          id={present ? `start-doc-${t.id}` : undefined}
          role="option"
          aria-selected={active}
          data-testid="start-doc"
        >
          {!editing && <button type="button" className="absolute inset-0 rounded-lg" onClick={onOpen} aria-label={tr('start.openItem', { v0: t.title })} />}
          <div className="pointer-events-none flex items-center gap-2">
            {editing ? (
              <TitleInput initial={t.title} onDone={(v) => (setEditing(false), v !== null && onRename(v))} />
            ) : (
              <span className="truncate text-[13px] font-semibold text-ink-1">{t.title}</span>
            )}
            <span className="ml-auto shrink-0 text-[11px] text-ink-2 tabular-nums">{tr('common.tagCount', { count: countChips(t.doc) })}</span>
          </div>
          <div className="pointer-events-none flex flex-col gap-1">
            <SectionTags doc={t.doc} />
            {t.doc.characters.length > 0 && (
              <span className="truncate text-[12px] text-ink-2">{tr('start.characterCount', { count: t.doc.characters.length, v1: characterNames(t.doc) })}</span>
            )}
          </div>
          <p className="pointer-events-none mt-auto truncate pr-16 text-[12px] text-ink-2">{en ? currentLang() === 'en' ? en : <LangText en={en} zh={previewZh(t.doc)} /> : tr('common.emptyPositive')}</p>
          {!editing && (
            <div className="absolute right-2 bottom-2 flex gap-0.5 opacity-0 transition-opacity duration-(--dur) group-focus-within:opacity-100 group-hover:opacity-100">
              <Tip label={tr('start.duplicate')}>
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded-sm text-ink-2 transition-colors duration-(--dur-fast) hover:text-ink-1"
                  onClick={onDuplicate}
                  aria-label={tr('start.duplicateItem', { v0: t.title })}
                  data-testid="start-doc-duplicate"
                >
                  <Icon icon={GitForkIcon} size={16} />
                </button>
              </Tip>
              <Tip label={tr('common.rename')}>
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded-sm text-ink-2 transition-colors duration-(--dur-fast) hover:text-ink-1"
                  onClick={() => setEditing(true)}
                  aria-label={tr('start.renameItem', { v0: t.title })}
                  data-testid="start-doc-rename"
                >
                  <Icon icon={PencilEdit02Icon} size={16} />
                </button>
              </Tip>
              <Tip label={tr('common.delete')}>
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded-sm text-ink-2 transition-colors duration-(--dur-fast) hover:text-danger"
                  onClick={onRemove}
                  aria-label={tr('start.deleteItem', { v0: t.title })}
                  data-testid="start-doc-remove"
                >
                  <Icon icon={Delete02Icon} size={16} />
                </button>
              </Tip>
            </div>
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40" onCloseAutoFocus={menu.onCloseAutoFocus} data-testid="start-doc-menu">
        <ContextMenuItem onSelect={onOpen}>
          <Icon size={14} icon={ArrowUpRight01Icon} />
          {tr('start.open')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onDuplicate} data-testid="start-doc-menu-duplicate">
          <Icon size={14} icon={GitForkIcon} />
          {tr('start.duplicate')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => menu.later(() => setEditing(true))} data-testid="start-doc-menu-rename">
          <Icon size={14} icon={PencilEdit02Icon} />
          {tr('common.rename')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onRemove} data-testid="start-doc-menu-delete">
          <Icon size={14} icon={Delete02Icon} />
          {tr('common.delete')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function TitleInput({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  useTranslation()
  const done = useRef(false)
  const finish = (v: string | null) => {
    if (done.current) return
    done.current = true
    onDone(v)
  }
  return (
    <input
      className="pointer-events-auto h-6 min-w-0 flex-1 rounded-md border border-lamp-text bg-work px-1.5 text-[13px] font-semibold text-ink-1 outline-none"
      defaultValue={initial}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') finish(e.currentTarget.value)
        else if (e.key === 'Escape') {
          e.stopPropagation()
          finish(null)
        }
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
      aria-label={tr('start.documentName')}
      data-testid="start-doc-title-input"
    />
  )
}

const RECENT_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2.5'

function RecentCard({ v: { r, title, doc, unsaved }, active, onOpen }: { v: RecentView; active: boolean; onOpen: () => void }) {
  useTranslation()
  const present = useIsPresent()
  const en = exportString(doc.base.prompt)
  return (
    <div
      id={present ? `start-recent-${r.id}` : undefined}
      role="option"
      aria-selected={active}
      className="group relative flex min-w-0 flex-col overflow-hidden rounded-lg border border-line-strong bg-work shadow-(--shadow-card) transition-[border-color,outline-color] duration-(--dur) outline-2 outline-transparent outline-offset-2 hover:border-ink-3/60 has-[button:focus-visible]:outline-ink-2 data-[active]:outline-(--accent)"
      data-active={active ? '' : undefined}
      data-result={present ? '' : undefined}
      data-testid="start-recent"
    >
      <Tip label={`${unsaved ? tr('start.unsavedLine') : ''}${new Date(r.closedAt).toLocaleString(currentLang() === 'zh' ? 'zh-CN' : 'en-US', { hour12: false })}`}>
        <button type="button" className="absolute inset-0 z-10 rounded-lg focus-visible:outline-none" onClick={onOpen} aria-label={tr('start.openRecent', { v0: title, v1: unsaved ? tr('start.unsavedSuffix') : '' })} />
      </Tip>
      <div className="aspect-[4/5] overflow-hidden border-b border-line bg-surface-2">
        <RecentPreview doc={doc} />
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 px-2.5 pt-1.5 pb-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-semibold text-ink-1">{title}</span>
          {unsaved && <><span className="size-[7px] shrink-0 rounded-full bg-ink-3/60" aria-hidden="true" data-testid="start-recent-unsaved" /><span className="sr-only">{tr('start.unsaved')}</span></>}
        </span>
        <span className="flex min-w-0 items-baseline gap-1.5 text-[11px] text-ink-2">
          <span className="min-w-0 truncate" data-testid="start-recent-prompt">{en || tr('common.emptyPositive')}</span>
          <span className="ml-auto shrink-0 tabular-nums">{relTime(r.closedAt)}</span>
        </span>
      </div>
    </div>
  )
}

function RecentPreview({ doc }: { doc: Doc }) {
  const docId = doc.meta.docId ?? ''
  const has = useGen((s) => !!docId && !!s.imageDocs?.has(docId))
  useEffect(() => {
    if (has) void useGen.getState().load(docId)
  }, [has, docId])
  const list = useShownHistory(docId)
  const img = has ? list?.[0] : undefined
  if (img) return <RecentThumb key={img.id} img={img} />
  if (has && !list) return null
  return (
    <span className="flex h-full flex-col justify-center gap-1 p-2.5" data-testid="start-recent-blocks">
      {filledSections(doc)
        .slice(0, 6)
        .map((s) => (
          <ThumbBar key={s.id} name={s.name} color={s.color} />
        ))}
    </span>
  )
}

function RecentThumb({ img }: { img: GenImage }) {
  const [url, setUrl] = useState<string | null | undefined>(() => thumbUrl(img.id))
  const [ready, setReady] = useState(() => wasShown(img.id))
  useEffect(() => wantThumb(img.id, () => imageBlob(img), setUrl), [img])
  if (!url) return null
  return (
    <img
      src={url}
      alt=""
      draggable={false}
      decoding="async"
      className="fade-img size-full object-cover object-[50%_18%]"
      data-state={ready ? 'ok' : undefined}
      onLoad={() => (markShown(img.id), setReady(true))}
      data-testid="start-recent-image"
    />
  )
}
