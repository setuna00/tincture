import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { usePanelRef } from 'react-resizable-panels'
import { useStore } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { ArrowDown01Icon, ArrowRight01Icon, Clock01Icon, Copy01Icon, Delete02Icon, Download04Icon, FileImportIcon, GridViewIcon, ImageAdd01Icon, Loading03Icon } from '@hugeicons/core-free-icons'
import { FIXED_SHADOW } from '@/components/foot'
import { Icon } from '@/components/icon'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from '@/components/ui/context-menu'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useHeight } from '@/lib/use-height'
import { cn } from '@/lib/utils'
import { imageUrl, NEXT_VERSION, stripFollow, useFollowing, useGen, useSelectedVersion, useShownHistory, useShownSelectedId, type GenImage } from '@/store/gen'
import { useMarks } from '@/store/gallery-marks'
import { useInpaint } from '@/store/inpaint'
import { usePrefs } from '@/store/prefs'
import { useHistoryGrid } from '@/store/right-panel'
import { getDocStore } from '@/store/tabs'
import { imageVersion, importPrompt, isCurrentPrompt, nextVersionN, promptSource, useMatchedVersion, useVersions, type DocVersion } from '@/store/versions'
import { badgeOf, imageLabel } from './action-meta'
import { dragOutProps } from './drag-out'
import { LostThumb } from './lost-thumb'
import { coverOf, foldOpen, historyKey, importLabel, pendingOpens, relatives, sameRoll, segments, selectVersion, setFold, useHistoryFold, useHistoryMenu, usePendingHistory, type Segment } from './history-nav'
import { copyImage, downloadImage, saveLabel } from './image-io'
import { ImageCopyTip } from '@/components/image-copy-tip'
import { canCopyImage } from '@/lib/clipboard'
import { HISTORY_DEFAULT, HISTORY_HEAD, HISTORY_MIN, historyMax, THUMB_PAD } from './layout'
import { VersionTag } from './version-tag'

export function HistorySplit({ tabId, docId, children }: { tabId: string; docId: string; children: ReactNode }) {
  useTranslation()
  const open = usePrefs((s) => s.historyOpen)
  const pref = usePrefs((s) => s.historyH)
  const panel = usePanelRef()
  const wrap = useRef<HTMLDivElement>(null)
  const regionH = useHeight(wrap)
  const max = historyMax(regionH)
  const stripH = Math.min(max, Math.max(HISTORY_MIN, pref))
  const [live, setLive] = useState<number | null>(null)
  const [animate, setAnimate] = useState(false)
  const animating = useRef(false)
  const cancelRun = useRef<(() => void) | undefined>(undefined)
  useEffect(() => () => cancelRun.current?.(), [])
  const run = (to: number) => {
    cancelRun.current?.()
    animating.current = true
    setAnimate(true)
    const frame = requestAnimationFrame(() => panel.current?.resize(to))
    const timer = setTimeout(() => {
      animating.current = false
      setAnimate(false)
    }, 300)
    cancelRun.current = () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true
      return
    }
    run(open ? HISTORY_HEAD + stripH : HISTORY_HEAD)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const save = (h: number) => usePrefs.getState().set({ historyH: Math.round(h) })
  // Changing defaultSize makes the panel library jump immediately; keep it stable so explicit resizes can animate.
  const [initial] = useState(() => (open ? HISTORY_HEAD + stripH : HISTORY_HEAD))
  const thumbH = Math.max(HISTORY_MIN, live ?? stripH) - THUMB_PAD
  return (
    <div ref={wrap} className="min-h-0 flex-1">
      <ResizablePanelGroup
        orientation="vertical"
        className="hist-split"
        data-animate={animate ? '' : undefined}
        resizeTargetMinimumSize={{ fine: 8, coarse: 20 }}
        onLayoutChanged={(_, meta) => {
          if (meta.isUserInteraction && open && panel.current) save(panel.current.getSize().inPixels - HISTORY_HEAD)
        }}
      >
        <ResizablePanel id="image-panel" className="flex h-full flex-col" groupResizeBehavior="preserve-relative-size" style={{ overflow: 'hidden' }}>
          {children}
        </ResizablePanel>
        <ResizableHandle
          className={cn(
            'z-10 bg-line-strong transition-colors duration-150 after:transition-colors after:duration-150 data-[separator=active]:after:bg-(--accent) data-[separator=hover]:after:bg-(--accent) data-[separator=disabled]:cursor-default',
            'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-7',
            FIXED_SHADOW,
          )}
          disabled={!open}
          disableDoubleClick
          onDoubleClick={() => {
            if (!open) return
            run(HISTORY_HEAD + HISTORY_DEFAULT)
            save(HISTORY_DEFAULT)
          }}
          aria-label={tr('gen.history.resize')}
          data-testid="history-resize"
        />
        <ResizablePanel
          id="history-panel"
          className="flex h-full flex-col"
          panelRef={panel}
          defaultSize={initial}
          minSize={open ? HISTORY_HEAD + HISTORY_MIN : HISTORY_HEAD}
          maxSize={open ? HISTORY_HEAD + max : HISTORY_HEAD}
          disabled={!open}
          groupResizeBehavior="preserve-pixel-size"
          style={{ overflow: 'hidden' }}
          onResize={(size) => {
            if (open && !animating.current) setLive(size.inPixels - HISTORY_HEAD)
          }}
        >
          <HistoryStrip tabId={tabId} docId={docId} open={open} thumbH={thumbH} />
        </ResizablePanel>
      </ResizablePanelGroup>
    </div>
  )
}

function HistoryStrip({ tabId, docId, open, thumbH }: { tabId: string; docId: string; open: boolean; thumbH: number }) {
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="gen-history" data-open={open ? '' : undefined}>
      <HistoryHead tabId={tabId} docId={docId} open={open} />
      <div className="min-h-0 flex-1" aria-hidden={!open} inert={!open}>
        <StripBody tabId={tabId} docId={docId} thumbH={thumbH} />
      </div>
    </div>
  )
}

function HistoryHead({ tabId, docId, open }: { tabId: string; docId: string; open: boolean }) {
  useTranslation()
  const doc = useStore(getDocStore(tabId), (s) => s.doc)
  const matched = useMatchedVersion(docId, doc)
  const versions = useVersions((s) => s.byDoc[docId])
  const n = matched ? matched.n : nextVersionN(versions)
  return (
    <div className="relative flex h-7 shrink-0 items-center gap-1.5 bg-shell px-3 text-[12px] text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink-1">
      <button
        type="button"
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-(--accent-text) focus-visible:ring-inset"
        onClick={() => usePrefs.getState().set({ historyOpen: !open })}
        aria-expanded={open}
        aria-label={open ? tr('gen.history.collapse') : tr('gen.history.expand')}
        data-row=""
        data-testid="history-head"
      />
      <Icon icon={Clock01Icon} size={14} className="pointer-events-none" />
      <span className="pointer-events-none">{tr('gen.history.title')}</span>
      <Tip label={tr('gen.history.expandAll')}>
        <Button variant="ghost" size="icon-xs" className="relative size-6 text-ink-2" onClick={() => useHistoryGrid.setState({ open: true })} aria-label={tr('gen.history.expandAll')} data-testid="history-expand">
          <Icon icon={GridViewIcon} size={14} />
        </Button>
      </Tip>
      {matched !== undefined && (
        <span className={cn('pointer-events-none ml-1 inline-flex font-semibold text-ink-1 transition-[opacity,visibility] duration-200', open ? 'invisible opacity-0' : 'opacity-100')} aria-hidden={open} data-testid="gen-version">
          <VersionTag n={n} current next={!matched} ai={matched?.kind === 'ai'} />
        </span>
      )}
      <Icon icon={ArrowDown01Icon} size={14} className={cn('pointer-events-none ml-auto transition-transform duration-200 ease-(--ease-out)', !open && 'rotate-180')} />
    </div>
  )
}

function StripBody({ tabId, docId, thumbH }: { tabId: string; docId: string; thumbH: number }) {
  useTranslation()
  const list = useShownHistory(docId)
  const versions = useVersions((s) => s.byDoc[docId])
  const selected = useShownSelectedId(docId)
  const viewing = useSelectedVersion(docId)
  const pickedNext = useGen((s) => s.selected[docId] === NEXT_VERSION)
  const following = useFollowing(docId)
  const doc = useStore(getDocStore(tabId), (s) => s.doc)
  const matched = useMatchedVersion(docId, doc)
  const { group, nextCount, label: pendingLabel } = usePendingHistory(docId, matched)
  const root = useRef<HTMLDivElement>(null)
  const { target, setTarget, onContextMenu } = useHistoryMenu(list, versions)

  useEffect(() => {
    const box = root.current
    const el = box?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')
    if (!box || !el) return
    const onWheel = (e: WheelEvent) => {
      if (useGen.getState().running) stripFollow.held = true
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    const onDown = (e: PointerEvent) => {
      if (useGen.getState().running && (e.target as HTMLElement).closest('[data-slot=scroll-area-scrollbar]')) stripFollow.held = true
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    box.addEventListener('pointerdown', onDown)
    return () => (el.removeEventListener('wheel', onWheel), box.removeEventListener('pointerdown', onDown))
  }, [versions, matched])
  const reveal = (smooth: boolean) => {
    const vp = root.current?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')
    const el = root.current?.querySelector<HTMLElement>('button[data-current]')
    if (!vp || !el) return
    const v = vp.getBoundingClientRect()
    const r = el.getBoundingClientRect()
    const d = r.left - 12 < v.left ? r.left - 12 - v.left : r.right + 12 > v.right ? r.right + 12 - v.right : 0
    if (d) vp.scrollBy({ left: d, behavior: smooth ? 'smooth' : 'auto' })
  }
  const runOn = !!group
  useEffect(() => {
    if (!runOn || !following) return
    stripFollow.held = false
    const f = requestAnimationFrame(() => reveal(true))
    return () => cancelAnimationFrame(f)
  }, [runOn, following])
  useEffect(() => {
    if (stripFollow.held) return
    reveal(false)
    // A new run slides in from no width; look again once it has its size.
    const t = setTimeout(() => !stripFollow.held && reveal(false), 260)
    return () => clearTimeout(t)
  }, [selected, viewing, pickedNext, list?.length, following])

  const onKeyDown = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    // Enter on a segment head or "+N" is that button's own click.
    if ((e.key !== 'Enter' || t === e.currentTarget || t.classList.contains('history-item')) && historyKey(docId, e)) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat || !selected) return
      useGen.getState().remove(docId, selected)
    }
  }
  const segs = useMemo(() => segments(list ?? [], versions), [list, versions])
  const maskKeys = useInpaint((s) => s.maskKeys)
  const manual = useHistoryFold((s) => s.byDoc[docId])
  const fav = useMarks((s) => s.fav)
  const selImg = useMemo(() => (selected && list?.find((x) => x.id === selected)) || null, [list, selected])
  const rel = useMemo(() => relatives(list ?? [], following ? null : selImg), [list, selImg, following])
  const pendingNew = pendingOpens(segs, pendingLabel)
  const open = foldOpen(segs, pendingNew, manual)

  // Opening or closing a segment keeps its head where it is on screen, so the view continues from there.
  const toggle = (key: string, to: boolean, anchor: HTMLElement | null) => {
    const vp = root.current?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')
    setFold(docId, key, to)
    if (!vp || !anchor) return
    const x0 = anchor.getBoundingClientRect().left
    const end = performance.now() + 400
    const hold = () => {
      if (!anchor.isConnected) return
      vp.scrollLeft += anchor.getBoundingClientRect().left - x0
      if (performance.now() < end) requestAnimationFrame(hold)
    }
    requestAnimationFrame(hold)
  }

  if (matched === undefined || !versions) return null
  // A lone label at the end when the editor's version has no image yet (or none at all: the dashed next one).
  const tailLabel = !group && (matched === null ? 'next' : matched && !segs.some((s) => s.label === matched.id) ? matched.id : null)
  const dimming = rel.related.size > 0
  const sel = following ? null : selImg
  const thumb = (img: GenImage) => (
    <HistoryThumb
      key={img.id}
      img={img}
      version={imageVersion(img, versions)?.n}
      height={thumbH}
      current={!following && img.id === selected}
      testId="history-item"
      related={rel.related.has(img.id) ? (img.id === rel.source ? 'source' : 'run') : dimming && img.id !== selected ? 'dim' : undefined}
      onClick={() => useGen.getState().select(docId, img.id)}
    />
  )
  const last = segs.at(-1)

  return (
    <ContextMenu onOpenChange={(open) => !open && setTarget(null)}>
      <ContextMenuTrigger asChild onContextMenu={onContextMenu}>
        <div ref={root} className="h-full outline-none" tabIndex={-1} onKeyDown={onKeyDown} data-testid="history-list">
          <ScrollArea orientation="horizontal" className="h-full">
            <div className="flex w-max items-center px-3" style={{ height: thumbH + THUMB_PAD - 1 }}>
              <AnimatePresence initial={false}>
                {segs.map((seg, i) => {
                  const on = open[i]
                  const cover = on ? null : coverOf(seg, sel, fav)
                  const head = (el: HTMLElement) => el.closest('section')?.querySelector<HTMLElement>('[data-testid=history-seg-head]') ?? null
                  return (
                    <Slot key={seg.key}>
                      <section
                        className="flex shrink-0 items-center"
                        data-testid="history-segment"
                        data-key={seg.key}
                        data-label={seg.label}
                        data-version={seg.v?.n}
                        data-open={on ? '' : undefined}
                        data-count={seg.images.length}
                      >
                        {i > 0 && <Between kind="label" h={thumbH} />}
                        <SegHead seg={seg} open={on} matched={matched} on={!!selImg && seg.images.includes(selImg)} onToggle={(el) => toggle(seg.key, !on, el)} />
                        <AnimatePresence initial={false}>
                          {cover ? (
                            <Slot key="cover">
                              <span className="flex shrink-0 items-center" data-testid="history-cover">
                                {thumb(cover)}
                                {seg.images.length > 1 && (
                                  <button
                                    type="button"
                                    className="ml-1 flex h-7 shrink-0 items-center rounded-md px-1.5 text-[12px] text-ink-2 tabular-nums outline-2 outline-offset-1 outline-transparent transition-[color,background-color,outline-color] duration-150 hover:bg-surface-2 hover:text-ink-1 focus-visible:outline-(--accent-text)"
                                    onClick={(e) => toggle(seg.key, true, head(e.currentTarget))}
                                    aria-expanded={false}
                                    aria-label={segTip(seg)}
                                    data-testid="history-seg-more"
                                  >
                                    +{seg.images.length - 1}
                                  </button>
                                )}
                              </span>
                            </Slot>
                          ) : (
                            seg.runs.map((g, j) => (
                              <Slot key={g.key}>
                                <section className="flex shrink-0 items-center" data-testid="history-group" data-version={seg.v?.n} data-label={seg.label}>
                                  {j > 0 && <Between kind={sameRoll(seg.runs[j - 1], g, maskKeys) ? 'roll' : 'run'} h={thumbH} />}
                                  <span className="flex shrink-0 items-center gap-1.5">{g.images.map(thumb)}</span>
                                </section>
                              </Slot>
                            ))
                          )}
                        </AnimatePresence>
                      </section>
                    </Slot>
                  )
                })}
                {group && (
                  <Slot key="pending">
                    <section className="flex shrink-0 items-center" data-testid="history-group-pending" data-label={pendingNew ? (pendingLabel ?? '') : last?.label}>
                      {last && <Between kind={pendingNew ? 'label' : 'run'} h={thumbH} />}
                      {pendingNew &&
                        (pendingLabel === 'next' ? (
                          <Node on={pickedNext} picked={false} onClick={() => useGen.getState().follow(docId)} count={nextCount} testId="history-node-next">
                            <VersionTag n={nextVersionN(versions)} next current={matched === null} />
                          </Node>
                        ) : (
                          <PendingLabel versions={versions} label={pendingLabel ?? ''} matched={matched} />
                        ))}
                      <span className="ml-1 flex shrink-0 items-center gap-1.5">
                        <Pending docId={docId} thumbH={thumbH} current={following} />
                      </span>
                    </section>
                  </Slot>
                )}
              </AnimatePresence>
              {tailLabel && (
                <section className="flex shrink-0 items-center" data-testid={tailLabel === 'next' ? 'history-group-next' : 'history-group-tail'} data-version={tailLabel === 'next' ? undefined : matched?.n}>
                  {segs.length > 0 && <Between kind="label" h={thumbH} />}
                  {tailLabel === 'next' ? (
                    <Node on={pickedNext} picked={pickedNext} onClick={() => useGen.getState().select(docId, NEXT_VERSION)} count={0} testId="history-node-next">
                      <VersionTag n={nextVersionN(versions)} next current />
                    </Node>
                  ) : (
                    matched && (
                      <Node on={matched.id === viewing?.id} picked={!selected && matched.id === viewing?.id} onClick={() => selectVersion(docId, matched)} vid={matched.id} count={0}>
                        <VersionTag n={matched.n} current ai={matched.kind === 'ai'} />
                      </Node>
                    )
                  )}
                </section>
              )}
            </div>
          </ScrollArea>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44" data-testid="history-menu">
        {target && <MenuItems tabId={tabId} docId={docId} img={target.img} v={target.v} node={target.node} />}
      </ContextMenuContent>
    </ContextMenu>
  )
}

const FOLD_EASE = [0.22, 1, 0.36, 1] as const
/** Runs slide in when a segment opens or closes and when a new run arrives. */
function Slot({ children }: { children: ReactNode }) {
  return (
    // 3px of padding (cancelled by the margin) leaves room for the selection ring while the wrapper clips.
    <motion.div
      className="-m-[3px] flex shrink-0 items-center p-[3px]"
      initial={{ width: 0, opacity: 0, overflow: 'hidden' }}
      animate={{ width: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }}
      exit={{ width: 0, opacity: 0, overflow: 'hidden' }}
      transition={{ duration: 0.2, ease: FOLD_EASE }}
    >
      {children}
    </motion.div>
  )
}

/** Between runs: a new prompt version gets a short line and its label; another run of the same version a short upright rule;
 * back-to-back rolls of the same source and mask nothing but the gap. */
function Between({ kind, h }: { kind: 'label' | 'run' | 'roll'; h: number }) {
  if (kind === 'roll') return <span className="w-1.5 shrink-0" aria-hidden />
  if (kind === 'run') return <span className="mx-[9px] w-px shrink-0 bg-line-strong" style={{ height: Math.round(h * 0.45) }} aria-hidden data-testid="history-rule" />
  return <span className="mx-[9px] h-px w-3 shrink-0 bg-line-strong" aria-hidden data-testid="history-link" />
}

/** Hover text of a closed segment head: "v3 · 8 images". */
function segName(seg: Segment) {
  return seg.imported ? tr('editor.naiImport.import2') : seg.v ? `v${seg.v.n}` : ''
}
const segTip = (seg: Segment) => [segName(seg), tr('gen.history.imageCount', { count: seg.images.length })].filter(Boolean).join(' · ')

/** A segment's label is its switch: v3 ⌄ open, v3 › closed. */
function SegHead({ seg, open, matched, on, onToggle }: { seg: Segment; open: boolean; matched: DocVersion | null; on: boolean; onToggle: (el: HTMLElement) => void }) {
  useTranslation()
  const [tip, setTip] = useState(false)
  const v = seg.v
  return (
    <span className="mr-1 flex shrink-0">
      <Tooltip open={tip && !open} onOpenChange={setTip}>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={cn(
              'flex h-7 shrink-0 items-center gap-0.5 rounded-md px-1.5 text-[12px] font-semibold tabular-nums outline-2 outline-offset-1 outline-transparent transition-[color,background-color,outline-color] duration-150 hover:bg-surface-2 focus-visible:outline-(--accent-text)',
              on ? 'text-ink-1' : 'text-ink-2',
            )}
            onClick={(e) => onToggle(e.currentTarget)}
            aria-expanded={open}
            aria-label={segTip(seg) || undefined}
            data-testid="history-seg-head"
            data-vid={v?.id}
          >
            {seg.imported ? (
              <span className="flex items-center gap-1" data-testid="history-node-import">
                <Icon icon={ImageAdd01Icon} size={14} />
                {tr('editor.naiImport.import2')}
              </span>
            ) : (
              v && <VersionTag n={v.n} current={v.id === matched?.id} ai={v.kind === 'ai'} />
            )}
            <Icon icon={ArrowRight01Icon} size={12} className={cn('text-ink-3 transition-transform duration-200 ease-(--ease-out)', open && 'rotate-90')} />
          </button>
        </TooltipTrigger>
        <TooltipContent>{segTip(seg)}</TooltipContent>
      </Tooltip>
    </span>
  )
}

function PendingLabel({ versions, label, matched }: { versions: DocVersion[]; label: string; matched: DocVersion | null }) {
  const v = versions.find((x) => x.id === label)
  if (!v) return <span className="w-0 shrink-0" />
  return (
    <span className="flex h-7 shrink-0 items-center px-1.5 text-[12px] font-semibold text-ink-2 tabular-nums">
      <VersionTag n={v.n} current={v.id === matched?.id} ai={v.kind === 'ai'} />
    </span>
  )
}

export function HistoryThumb({ img, version, height, current, testId, related, onClick }: { img: GenImage; version?: number; height: number; current: boolean; testId: string; related?: 'source' | 'run' | 'dim'; onClick: () => void }) {
  useTranslation()
  return (
    <button
      type="button"
      className="history-item shrink-0"
      style={{ height, width: 'auto', aspectRatio: `${img.width} / ${img.height}` }}
      data-current={current ? '' : undefined}
      data-related={related}
      onClick={onClick}
      aria-label={imageLabel(img, version)}
      data-testid={testId}
      data-id={img.id}
      data-missing={img.missing ? '' : undefined}
      {...(img.missing ? {} : dragOutProps(() => [img]))}
    >
      {img.missing ? <LostThumb /> : <img src={imageUrl(img)} alt="" loading="lazy" decoding="async" draggable={false} />}
      <ThumbBadge img={img} />
      {related === 'source' && (
        <span className="absolute top-[3px] left-[3px] z-[1] rounded-[4px] bg-black/60 px-1 text-[11px] leading-4 text-white" data-testid="history-source-tag">
          {tr('gen.history.original')}
        </span>
      )}
    </button>
  )
}

function ThumbBadge({ img }: { img: GenImage }) {
  useTranslation()
  const b = badgeOf(img)
  if (!b || img.label === 'import') return null
  return (
    <span className="absolute bottom-[3px] left-[3px] z-[1] grid size-[18px] place-items-center rounded-[4px] bg-black/60 text-white" data-testid="history-badge" data-label={img.label}>
      <Icon icon={b.icon} size={12} />
    </span>
  )
}

export function Node({ on, picked, onClick, vid, count, testId = 'history-node', children }: { on: boolean; picked: boolean; onClick: () => void; vid?: string; count: number; testId?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'flex h-7 shrink-0 items-center rounded-md px-1.5 text-[12px] font-semibold tabular-nums outline-2 outline-offset-1 outline-transparent transition-[color,background-color,outline-color] duration-150 hover:bg-surface-2 focus-visible:outline-(--accent-text)',
        on ? 'text-ink-1' : 'text-ink-2',
        picked && 'outline-(--accent)',
      )}
      onClick={onClick}
      data-current={picked ? '' : undefined}
      data-testid={testId}
      data-vid={vid}
      data-count={count}
    >
      {children}
    </button>
  )
}

export function Pending({ docId, thumbH, current, onPick }: { docId: string; thumbH: number; current?: boolean; onPick?: () => void }) {
  useTranslation()
  const running = useGen(useShallow(({ running }) => {
    if (running?.docId !== docId) return null
    const { previews, done, width, height, progress, job } = running
    return { previews, done, width, height, progress, job }
  }))
  if (!running) return null
  const items = running.previews.map((url, i) => ({ url, i })).filter(({ i }) => !running.done[i])
  return (
    <>
      {items.map(({ url, i }, k) => (
        <button
          key={`run${i}`}
          type="button"
          className="history-item shrink-0"
          style={{ height: thumbH, width: 'auto', aspectRatio: `${running.width} / ${running.height}` }}
          onClick={() => {
            useGen.getState().follow(docId)
            onPick?.()
          }}
          aria-label={tr('gen.page.generating')}
          data-current={current && k === 0 ? '' : undefined}
          data-testid="history-pending"
        >
          {url ? (
            <img src={url} alt="" className="opacity-70 blur-[2px]" draggable={false} />
          ) : (
            <>
              {running.job.type === 'action' && <img src={imageUrl(running.job.source)} alt="" className="opacity-45" draggable={false} />}
              <span className="absolute inset-0 grid place-items-center text-ink-2">
                <Icon icon={Loading03Icon} size={16} className="animate-spin" />
              </span>
            </>
          )}
          {running.job.type === 'action' && running.job.indeterminate ? (
            <span className="absolute inset-x-0 bottom-0 h-0.5 overflow-hidden">
              <span className="progress-indeterminate absolute inset-y-0 w-[35%] bg-lamp" />
            </span>
          ) : (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-lamp transition-[width] duration-300" style={{ width: `${Math.round(running.progress * 100)}%` }} />
          )}
        </button>
      ))}
    </>
  )
}

export function MenuItems({ tabId, docId, img, v, node }: { tabId: string; docId: string; img: GenImage | null; v: DocVersion | null; node: boolean }) {
  useTranslation()
  const store = getDocStore(tabId)
  const doc = useStore(store, (s) => s.doc)
  const prompt = promptSource(node ? null : img, v)
  const same = prompt ? isCurrentPrompt(doc, prompt) : true
  return (
    <>
      {prompt && (
        <ContextMenuItem disabled={same} onSelect={() => importPrompt(store, prompt)} data-testid="history-menu-revert">
          <Icon icon={FileImportIcon} size={14} />
          {importLabel()}
        </ContextMenuItem>
      )}
      {img && (
        <>
          {prompt && <ContextMenuSeparator />}
          <ImageCopyTip>
            <ContextMenuItem disabled={!canCopyImage()} onSelect={() => void copyImage(img)} data-testid="history-menu-copy">
              <Icon icon={Copy01Icon} size={14} />
              {tr('gen.image.copy')}
            </ContextMenuItem>
          </ImageCopyTip>
          <ContextMenuItem onSelect={() => void downloadImage(img)} data-testid="history-menu-download">
            <Icon icon={Download04Icon} size={14} />
            {saveLabel()}
          </ContextMenuItem>
          {!node && (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onSelect={() => useGen.getState().remove(docId, img.id)} data-testid="history-menu-delete">
                <Icon icon={Delete02Icon} size={14} />

                {tr('gen.image.trash')}
                <ContextMenuShortcut>Del</ContextMenuShortcut>
              </ContextMenuItem>
            </>
          )}
        </>
      )}
    </>
  )
}
