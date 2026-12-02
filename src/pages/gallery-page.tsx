import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import { useEffect, useMemo } from 'react'
import { useHotkeys } from 'react-hotkeys-hook'
import { Album02Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { docGroups, NamerContext, openSide, overlayOpen, scopeLabel, useGalleryView } from '@/components/gallery/data'
import { GalleryDetail } from '@/components/gallery/detail'
import { GalleryGrid, type GridSection } from '@/components/gallery/grid'
import { GalleryHeader } from '@/components/gallery/header'
import { GalleryMenu } from '@/components/gallery/menu'
import { GalleryNav, GalleryRail } from '@/components/gallery/nav'
import { SideBar, SideBySide } from '@/components/gallery/side-by-side'
import { GalleryViewer, ViewerBar } from '@/components/gallery/viewer'
import { OTHER_DOCS } from '@/lib/gallery-ids'
import { groupByDoc, SIDE_MAX, type DocSection, type Entry, type Stack } from '@/lib/gallery-stacks'
import { cn } from '@/lib/utils'
import { enterGalleryScope, IMPORTED, purgeImages, toggleFav, trashImages, useGallery, useGalleryUi, useMarks } from '@/store/gallery'
import { usePrefs } from '@/store/prefs'

/** Fold / unfold one document in the group-by-document view; folding drops its images from the selection. */
function foldDoc(key: string, sections: readonly DocSection[]) {
  const ui = useGalleryUi.getState()
  if (ui.foldedDocs.includes(key)) return ui.set({ foldedDocs: ui.foldedDocs.filter((k) => k !== key) })
  const ids = new Set(sections.find((d) => d.key === key)?.entries.flatMap((e) => (e.kind === 'one' ? [e.img.id] : e.stack.items.map((x) => x.id))) ?? [])
  const inDoc = (id: string | null) => !!id && ids.has(id)
  const selected = ui.selected.filter((id) => !inDoc(id))
  ui.set({ foldedDocs: [...ui.foldedDocs, key], selected, anchor: inDoc(ui.anchor) ? null : ui.anchor, cursor: inDoc(ui.cursor) ? null : ui.cursor })
}

const SLIDE = 'transition-[grid-template-columns] duration-200 ease-(--ease-out) motion-reduce:transition-none'

export function GalleryPage() {
  const { i18n } = useTranslation()
  useEffect(() => void useGallery.getState().load(), [])
  const view = useGalleryView()
  const { loaded, all, scoped, searched, visible, entries, groups, live, tpls, dirs, narrowed, namer, order } = view
  const leftOpen = usePrefs((s) => s.galleryLeftOpen)
  const rightOpen = usePrefs((s) => s.galleryRightOpen)
  const scope = useGalleryUi((s) => s.scope)
  const query = useGalleryUi((s) => s.query)
  const filters = useGalleryUi((s) => s.filters)
  const sortBy = usePrefs((s) => s.gallerySortBy)
  const sortDir = usePrefs((s) => s.gallerySortDir)
  const viewing = useGalleryUi((s) => s.viewing)
  const side = useGalleryUi((s) => s.side)
  const label = scopeLabel(scope, groups, dirs, tpls)
  const inStack = useGalleryUi((s) => s.inStack)
  const stack = useMemo(() => (inStack ? (entries.find((e) => e.kind === 'stack' && e.stack.key === inStack) as { kind: 'stack'; stack: Stack } | undefined)?.stack : undefined), [entries, inStack])
  useEffect(() => {
    if (inStack && loaded && !stack) useGalleryUi.getState().set({ inStack: null })
  }, [inStack, loaded, stack])
  const byDoc = usePrefs((s) => s.galleryByDoc) && !stack && !scope.startsWith('doc:')
  const folded = useGalleryUi((s) => s.foldedDocs)
  const docSections = useMemo(() => {
    if (!byDoc) return null
    const named = new Map(groups.map((g) => [g.tabId, g.title]))
    const fallback = new Map(docGroups(all, {}).map((g) => [g.tabId, g.title]))
    // Images of documents closed without saving share one group before the imported ones.
    const title = (key: string) => (key === OTHER_DOCS ? tr('gallery.galleryPage.otherImages') : (named.get(key) ?? fallback.get(key) ?? tr('gallery.galleryPage.untitled')))
    return groupByDoc(entries, sortBy, sortDir, title, [OTHER_DOCS, IMPORTED], (tab) => (tab === IMPORTED || live.has(tab) ? tab : OTHER_DOCS))
  }, [byDoc, entries, sortBy, sortDir, groups, all, live, i18n.language])
  const gridSections: GridSection[] | null = useMemo(
    () => docSections?.map((d) => ({ key: d.key, label: d.title, count: d.count, n: folded.includes(d.key) ? 0 : d.entries.length, fold: { open: !folded.includes(d.key) } })) ?? null,
    [docSections, folded],
  )
  const gridEntries: Entry[] = useMemo(
    () => (stack ? order(stack.items.map((img) => ({ kind: 'one' as const, img }))) : docSections ? docSections.flatMap((d) => (folded.includes(d.key) ? [] : d.entries)) : entries),
    [stack, entries, order, docSections, folded],
  )
  const shown = useMemo(() => gridEntries.map((e) => (e.kind === 'one' ? e.img : e.stack.cover)), [gridEntries])
  const viewItems = viewing && !shown.some((x) => x.id === viewing) ? visible : shown
  const sideImgs = useMemo(() => {
    if (!side) return []
    const set = new Set(side)
    const order = entries.flatMap((e) => (e.kind === 'one' ? [e.img] : e.stack.items))
    return order.filter((x) => set.has(x.id)).slice(0, SIDE_MAX)
  }, [side, entries])

  useEffect(() => {
    if (!loaded) return
    const gone = (scope.startsWith('doc:') && !groups.some((g) => `doc:${g.tabId}` === scope)) || (scope.startsWith('dir:') && !dirs.some((d) => `dir:${d.id}` === scope)) || (scope.startsWith('tpl:') && !tpls.some((t) => `tpl:${t.id}` === scope))
    if (gone) enterGalleryScope('all')
  }, [loaded, scope, groups, dirs, tpls])
  const visibleKey = visible.map((x) => x.id).join()
  useEffect(() => {
    const vis = new Set(visibleKey.split(','))
    const ui = useGalleryUi.getState()
    const sel = ui.selected.filter((id) => vis.has(id))
    if (sel.length !== ui.selected.length) ui.set({ selected: sel })
    if (loaded && ui.cursor && !vis.has(ui.cursor)) ui.set({ cursor: null })
    if (ui.viewing && !vis.has(ui.viewing)) ui.set({ viewing: null })
    if (ui.side) {
      const s = ui.side.filter((id) => vis.has(id))
      if (s.length !== ui.side.length) ui.set({ side: s.length > 1 ? s : null })
    }
  }, [visibleKey, loaded])

  useHotkeys('f', (e) => {
    if (e.repeat || overlayOpen() || useGalleryUi.getState().scope === 'trash') return
    toggleFav(useGalleryUi.getState().selected)
  })
  useHotkeys(['delete', 'backspace'], () => {
    if (overlayOpen()) return
    const ids = useGalleryUi.getState().selected
    if (!ids.length) return
    if (ids.every((id) => id in useMarks.getState().trash)) void purgeImages(ids)
    else void trashImages(ids)
  })
  useHotkeys('shift+space', (e) => {
    const ui = useGalleryUi.getState()
    if (overlayOpen() || ui.side || ui.viewing) return
    e.preventDefault()
    openSide(ui.selected)
  })

  const empty = !loaded
    ? null
    : !all.length
      ? { title: tr('gallery.galleryPage.noImages'), sub: tr('gallery.galleryPage.imagesGeneratedInTheEditorAndNAI') }
      : !scoped.length
        ? {
            title: scope === 'fav' ? tr('gallery.galleryPage.noFavoriteImages') : scope === 'trash' ? tr('gallery.galleryPage.noImagesInTrash') : tr('gallery.galleryPage.noImages'),
            sub: scope === 'fav' ? tr('gallery.galleryPage.selectImagesAndPressFToFavorite') : scope.startsWith('dir:') ? tr('gallery.galleryPage.dragImagesToACollectionOnThe') : '',
          }
        : !visible.length
          ? { title: query.trim() ? tr('gallery.galleryPage.noImagesMatching', { v0: query.trim() }) : tr('gallery.galleryPage.noImagesMatchTheFilters'), sub: '' }
          : null

  return (
    <NamerContext value={namer}>
    <div
      className={cn('grid h-full min-h-0 grid-cols-[var(--gl)_minmax(0,1fr)_var(--gr)]', SLIDE, leftOpen ? '[--gl:var(--lib-tree-w)]' : '[--gl:30px]', rightOpen ? '[--gr:var(--gallery-detail-w)]' : '[--gr:30px]')}
      data-testid="gallery-page"
    >
      <div className="min-h-0 overflow-hidden">{leftOpen ? <GalleryNav all={all} groups={groups} tpls={tpls} dirs={dirs} /> : <GalleryRail side="left" />}</div>
      <section className="relative flex min-h-0 min-w-0 flex-col bg-work">
        {viewing ? (
          <ViewerBar items={viewItems} id={viewing} />
        ) : side ? (
          <SideBar shown={sideImgs.length} total={side.length} />
        ) : (
          <>
            <GalleryHeader label={label} total={scoped.length} shown={visible.length} narrowed={narrowed} scoped={scoped} searched={searched} stack={stack} />
          </>
        )}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {!loaded ? (
            <p className="m-auto text-[13px] text-ink-3">{tr('gallery.galleryPage.loading')}</p>
          ) : empty ? (
            <div className="page-in m-auto flex flex-col items-center gap-2 pb-16 text-center" data-testid="gallery-empty">
              {!all.length && <Icon icon={Album02Icon} size={32} className="mb-1 text-ink-3" />}
              <span className="text-[13px] text-ink-2">{empty.title}</span>
              {empty.sub && <span className="text-[12px] text-ink-2">{empty.sub}</span>}
            </div>
          ) : (
            <GalleryMenu all={all} entries={gridEntries}>
              <div className="flex min-h-0 flex-1 flex-col">
                <GalleryGrid label={stack ? namer.stack(stack.items, stack.cover) : label || tr('gallery.nav.gallery')} entries={gridEntries} sections={gridSections} onFold={(key) => foldDoc(key, docSections ?? [])} resetKey={JSON.stringify([scope, query, filters, sortBy, sortDir])} hidden={!!viewing || !!side} />
              </div>
            </GalleryMenu>
          )}
          {side && !viewing && <SideBySide imgs={sideImgs} />}
          {viewing && <GalleryViewer items={viewItems} id={viewing} />}
        </div>
      </section>
      <div className="min-h-0 overflow-hidden">{rightOpen ? <GalleryDetail all={all} entries={entries} scopeLabel={label} scopeCount={scoped.length} /> : <GalleryRail side="right" />}</div>
    </div>
    </NamerContext>
  )
}

export function GalleryHint() {
  useTranslation()
  const viewing = useGalleryUi((s) => !!s.viewing)
  const side = useGalleryUi((s) => !!s.side)
  const inStack = useGalleryUi((s) => !!s.inStack)
  const inTrash = useGalleryUi((s) => s.scope === 'trash')
  const del = inTrash ? tr('gallery.galleryPage.delPermanentlyDelete') : tr('gallery.galleryPage.delMoveToTrash')
  return (
    <span className="truncate max-sm:hidden" data-testid="status-hint" data-state={viewing ? 'gallery-view' : side ? 'gallery-side' : 'gallery'}>
      {viewing
        ? tr('gallery.galleryPage.previousNextClickViewImageCtrlWheel', { v0: inTrash ? '' : tr('gallery.galleryPage.fFavorite') })
        : side
          ? tr('gallery.galleryPage.ctrlWheelZoomShiftDragPanDouble')
          : inTrash
            ? inStack
              ? tr('gallery.galleryPage.clickSelectCtrlShiftClickMultiSelect', { v0: del })
              : tr('gallery.galleryPage.clickSelectCtrlShiftClickMultiSelect2', { v0: del })
            : inStack
              ? tr('gallery.galleryPage.clickSelectCtrlShiftClickMultiSelect3', { v0: del })
              : tr('gallery.galleryPage.clickSelectCtrlShiftClickMultiSelect4', { v0: del })}
    </span>
  )
}
