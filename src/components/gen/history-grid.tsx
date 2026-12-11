import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useMemo, useRef } from 'react'
import { useStore } from 'zustand'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { ArrowDown01Icon, Clock01Icon, ImageAdd01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Slider } from '@/components/ui/slider'
import { NEXT_VERSION, useFollowing, useGen, useShownHistory, useShownSelectedId, useSelectedVersion } from '@/store/gen'
import { usePrefs } from '@/store/prefs'
import { useHistoryGrid } from '@/store/right-panel'
import { getDocStore } from '@/store/tabs'
import { imageVersion, nextVersionN, useMatchedVersion, useVersions, type DocVersion } from '@/store/versions'
import { HistoryThumb, MenuItems, Node, Pending } from './history'
import { pendingOpens, segments, selectVersion, useHistoryMenu, usePendingHistory } from './history-nav'
import { VersionTag } from './version-tag'
import { zoomWheel } from '@/lib/keys'

const GRID_MIN = 80
const GRID_MAX = 240

const close = () => useHistoryGrid.setState({ open: false })

export function HistoryGridLayer({ tabId, docId }: { tabId: string; docId: string }) {
  useTranslation()
  const open = useHistoryGrid((s) => s.open)
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => useHistoryGrid.setState({ open: o })} modal={false}>
      <DialogPrimitive.Content
        className="absolute inset-0 z-10 flex flex-col bg-shell outline-none duration-200 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-bottom-2 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-2 motion-reduce:animate-none"
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement | null)?.focus()
        }}
        onInteractOutside={(e) => e.preventDefault()}
        aria-describedby={undefined}
        data-testid="history-grid"
      >
        <DialogPrimitive.Title className="sr-only">{tr('gen.history.title')}</DialogPrimitive.Title>
        <GridBody tabId={tabId} docId={docId} />
      </DialogPrimitive.Content>
    </DialogPrimitive.Root>
  )
}

function GridBody({ tabId, docId }: { tabId: string; docId: string }) {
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
  const gridH = usePrefs((s) => s.historyGridH)
  const scroll = useRef<HTMLDivElement>(null)
  const { target, setTarget, onContextMenu } = useHistoryMenu(list, versions)

  const segs = useMemo(() => segments(list ?? [], versions), [list, versions])

  const ready = matched !== undefined && !!versions
  useEffect(() => {
    if (!ready) return
    const el = scroll.current?.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]')
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!zoomWheel(e)) return
      e.preventDefault()
      const cur = usePrefs.getState().historyGridH
      const next = Math.round(Math.min(GRID_MAX, Math.max(GRID_MIN, cur * (e.deltaY < 0 ? 1.1 : 1 / 1.1))))
      if (next !== cur) usePrefs.getState().set({ historyGridH: next })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ready])
  useEffect(() => {
    if (!ready) return
    const f = requestAnimationFrame(() => scroll.current?.querySelector('button[data-current]')?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(f)
  }, [ready])

  const pick = (f: () => void) => {
    f()
    close()
  }

  if (!ready) return null
  const row = (key: string, node: React.ReactNode, body: React.ReactNode, testId: string, n?: number, seg?: string) => (
    <section key={key} className="grid grid-cols-[60px_minmax(0,1fr)] gap-3" data-testid={testId} data-version={n} data-key={seg}>
      <div className="flex items-center" style={{ height: gridH }}>
        {node}
      </div>
      <div className="flex flex-wrap gap-2">{body}</div>
    </section>
  )

  return (
    <>
      <header className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line pr-1.5 pl-3 text-[12px] text-ink-2">
        <Icon icon={Clock01Icon} size={14} />
        <span>{tr('gen.history.title')}</span>
        <span className="tabular-nums" data-testid="history-grid-count">
          · {tr('gen.history.imageCount', { count: list?.length ?? 0 })}
        </span>
        <Tip label={tr('gen.history.thumbSizeHint')}>
          <div className="ml-auto flex h-7 w-28 items-center px-1" data-testid="history-grid-size">
            <Slider min={GRID_MIN} max={GRID_MAX} step={4} value={[gridH]} onValueChange={([v]) => usePrefs.getState().set({ historyGridH: v })} aria-label={tr('gen.history.thumbSize')} />
          </div>
        </Tip>
        <Tip label={tr('start.collapse')}>
          <Button variant="ghost" size="icon-sm" className="text-ink-2" onClick={close} aria-label={tr('start.collapse')} data-testid="history-grid-close">
            <Icon icon={ArrowDown01Icon} size={16} />
          </Button>
        </Tip>
      </header>
      <ContextMenu onOpenChange={(o) => !o && setTarget(null)}>
        <ContextMenuTrigger asChild onContextMenu={onContextMenu}>
          <div ref={scroll} className="min-h-0 flex-1">
            <ScrollArea className="h-full">
              <div className="flex flex-col gap-3 p-3">
                {group && pendingOpens(segs, pendingLabel) &&
                  row(
                    'pending',
                    pendingLabel === 'next' ? (
                      <Node on={pickedNext} picked={false} onClick={() => pick(() => useGen.getState().follow(docId))} count={nextCount} testId="history-node-next">
                        <VersionTag n={nextVersionN(versions)} next current={matched === null} />
                      </Node>
                    ) : (
                      <SegLabel v={versions.find((v) => v.id === pendingLabel) ?? null} matched={matched} />
                    ),
                    <Pending docId={docId} thumbH={gridH} current={following} onPick={close} />,
                    'history-grid-next',
                  )}
                {!group && (matched === null || (matched && !segs.some((s) => s.label === matched.id))) &&
                  row(
                    'tail',
                    matched ? (
                      <Node on={matched.id === viewing?.id} picked={!selected && matched.id === viewing?.id} onClick={() => pick(() => selectVersion(docId, matched))} vid={matched.id} count={0}>
                        <VersionTag n={matched.n} current ai={matched.kind === 'ai'} />
                      </Node>
                    ) : (
                      <Node on={pickedNext} picked={pickedNext} onClick={() => pick(() => useGen.getState().select(docId, NEXT_VERSION))} count={0} testId="history-node-next">
                        <VersionTag n={nextVersionN(versions)} next current />
                      </Node>
                    ),
                    null,
                    matched ? 'history-grid-tail' : 'history-grid-next',
                    matched?.n,
                  )}
                {[...segs].reverse().map((seg, i) =>
                  row(
                    seg.key,
                    seg.imported ? (
                      <span className="flex h-7 items-center gap-1 px-1.5 text-[12px] font-semibold whitespace-nowrap text-ink-2" data-testid="history-node-import">
                        <Icon icon={ImageAdd01Icon} size={14} />
                        {tr('editor.naiImport.import2')}
                      </span>
                    ) : (
                      <SegLabel v={seg.v} matched={matched} />
                    ),
                    <>
                      {seg.images.map((img) => (
                        <HistoryThumb key={img.id} img={img} version={imageVersion(img, versions)?.n} height={gridH} current={!following && img.id === selected} testId="history-grid-item"
                          onClick={() => pick(() => useGen.getState().select(docId, img.id))}
                        />
                      ))}
                      {group && i === 0 && !pendingOpens(segs, pendingLabel) && <Pending docId={docId} thumbH={gridH} current={following} onPick={close} />}
                    </>,
                    'history-grid-group',
                    seg.v?.n,
                    seg.key,
                  ),
                )}
              </div>
            </ScrollArea>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-44" data-testid="history-menu">
          {target && <MenuItems tabId={tabId} docId={docId} img={target.img} v={target.v} node={target.node} />}
        </ContextMenuContent>
      </ContextMenu>
    </>
  )
}

/** A segment's version in the grid: every row is open there, so the label is only a label. */
function SegLabel({ v, matched }: { v: DocVersion | null; matched: DocVersion | null }) {
  if (!v) return null
  return (
    <span className="flex h-7 items-center px-1.5 text-[12px] font-semibold text-ink-2 tabular-nums" data-testid="history-node" data-vid={v.id}>
      <VersionTag n={v.n} current={v.id === matched?.id} ai={v.kind === 'ai'} />
    </span>
  )
}
