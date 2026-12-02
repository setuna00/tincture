import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { motion } from 'motion/react'
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import {
  Copy01Icon,
  FolderAddIcon,
  StarIcon,
} from '@hugeicons/core-free-icons'
import { ArtistMedia, CollectionChecklist } from '@/components/artist-media'
import { copyText } from '@/components/copy-button'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { Input } from '@/components/ui/input'
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from '@/components/ui/pagination'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SelMark } from '@/components/sel-mark'
import { Tip } from '@/components/tip'
import { useArtistPosts } from '@/lib/artist-db'
import { pickPosts, type RatingMode } from '@/lib/danbooru-core'
import { formatCount } from '@/lib/tagdb'
import { useAfterMenu } from '@/components/after-menu'
import { FAV_COLLECTION, isFavArtist, useLibrary } from '@/store/library'
import { EASE, type Row } from '@/components/artists/data'

const CARD_MIN = 176
const GAP = 16
export const PAGE_SIZE = 60

/** Keep cards in one name-keyed layer so Motion preserves element identity and animates positions when the column count changes. */
export function ArtistGrid({
  rows,
  mode,
  selected,
  scrollEl,
  onSelect,
  onPick,
  onNewCollection,
}: {
  rows: Row[]
  mode: RatingMode
  selected: string | null
  scrollEl: HTMLElement | null
  onSelect: (name: string) => void
  onPick: (name: string) => void
  onNewCollection: (names: string[]) => void
}) {
  useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [top, setTop] = useState(0)
  const [extra, setExtra] = useState(38)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !scrollEl) return
    const update = () => {
      setWidth(el.clientWidth)
      setTop(el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    ro.observe(scrollEl.firstElementChild ?? scrollEl)
    return () => ro.disconnect()
  }, [scrollEl])
  const cols = Math.max(1, Math.floor((width + GAP) / (CARD_MIN + GAP)))
  const cardW = width ? (width - GAP * (cols - 1)) / cols : CARD_MIN
  const rowH = Math.round(cardW + extra)
  const virt = useVirtualizer({
    count: Math.ceil(rows.length / cols),
    getScrollElement: () => scrollEl,
    estimateSize: () => rowH + GAP,
    overscan: 2,
    scrollMargin: top,
  })
  useLayoutEffect(() => virt.measure(), [rowH, cols, virt])
  useLayoutEffect(() => {
    const card = ref.current?.querySelector<HTMLElement>('[data-artist-card]')
    if (card && Math.abs(card.offsetHeight - card.offsetWidth - extra) > 0.5) setExtra(card.offsetHeight - card.offsetWidth)
  })
  const selectedIndex = selected ? rows.findIndex((r) => r.name === selected) : -1
  const scrolledFor = useRef<{ selected: string | null; cols: number } | null>(null)
  const measured = width > 0
  useEffect(() => {
    if (!measured) return
    const last = scrolledFor.current
    scrolledFor.current = { selected, cols }
    if (!last || selectedIndex < 0 || (last.selected === selected && last.cols === cols)) return
    const t = setTimeout(() => virt.scrollToIndex(Math.floor(selectedIndex / cols), { align: 'auto' }), 260)
    return () => clearTimeout(t)
  }, [measured, selected, selectedIndex, cols, virt])

  const [cursor, setCursor] = useState<string | null>(null)
  const tabStop = selectedIndex >= 0 ? selected : cursor && rows.some((r) => r.name === cursor) ? cursor : (rows[0]?.name ?? null)
  const focusName = useRef<string | null>(null)
  const move = (name: string, key: string) => {
    const at = rows.findIndex((r) => r.name === name)
    const d = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : key === 'ArrowUp' ? -cols : key === 'ArrowDown' ? cols : 0
    const to = at + d
    if (!d || at < 0 || to < 0 || to >= rows.length) return
    const next = rows[to].name
    setCursor(next)
    if (selected) onPick(next)
    focusName.current = next
    virt.scrollToIndex(Math.floor(to / cols), { align: 'auto' })
  }
  const moveRef = useRef(move)
  useLayoutEffect(() => {
    moveRef.current = move
  })
  const onMove = useCallback((name: string, key: string) => moveRef.current(name, key), [])
  useEffect(() => {
    const name = focusName.current
    if (!name) return
    const el = ref.current?.querySelector<HTMLElement>(`[data-artist-card][data-name="${CSS.escape(name)}"]`)
    if (!el) return
    focusName.current = null
    el.focus({ preventScroll: true })
  })

  const items = virt.getVirtualItems()
  return (
    <motion.div
      ref={ref}
      className="relative"
      style={{ height: Math.max(0, virt.getTotalSize() - GAP) }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18, ease: EASE }}
      data-testid="artist-grid"
    >
      {items.flatMap((vr) =>
        rows.slice(vr.index * cols, vr.index * cols + cols).map((r, c) => (
          <ArtistCard
            key={r.name}
            row={r}
            mode={mode}
            top={vr.start - top}
            left={c * (cardW + GAP)}
            width={cardW}
            selected={r.name === selected}
            tabbable={r.name === tabStop}
            onSelect={onSelect}
            onMove={onMove}
            onNewCollection={onNewCollection}
          />
        )),
      )}
    </motion.div>
  )
}

function pageItems(page: number, count: number): (number | null)[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1)
  if (page <= 4) return [1, 2, 3, 4, 5, null, count]
  if (page >= count - 3) return [1, null, count - 4, count - 3, count - 2, count - 1, count]
  return [1, null, page - 1, page, page + 1, null, count]
}

export function ArtistPager({ page, count, onPage }: { page: number; count: number; onPage: (p: number) => void }) {
  useTranslation()
  const [jump, setJump] = useState('')
  if (count <= 1) return null
  const go = (p: number) => {
    const to = Math.min(count, Math.max(1, p))
    if (to !== page) onPage(to)
  }
  return (
    <Pagination className="flex-wrap items-center gap-x-5 gap-y-2" data-testid="artist-pager">
      <PaginationContent>
        <PaginationItem>
          <PaginationPrevious text={tr('artists.artistsPage.previous')} aria-label={tr('artists.artistsPage.previous')} disabled={page <= 1} onClick={() => go(page - 1)} className="text-ink-2" data-testid="artist-page-prev" />
        </PaginationItem>
        {pageItems(page, count).map((p, i) =>
          p === null ? (
            <PaginationItem key={`gap-${i}`}>
              <PaginationEllipsis className="text-ink-3" />
            </PaginationItem>
          ) : (
            <PaginationItem key={p}>
              <PaginationLink
                isActive={p === page}
                onClick={() => go(p)}
                aria-label={tr('artists.artistsPage.page', { v0: p })}
                className={`w-auto min-w-7 px-1.5 text-[12px] tabular-nums ${p === page ? 'text-ink-1' : 'text-ink-2'}`}
                data-testid="artist-page"
              >
                {p}
              </PaginationLink>
            </PaginationItem>
          ),
        )}
        <PaginationItem>
          <PaginationNext text={tr('artists.artistsPage.next')} aria-label={tr('artists.artistsPage.next')} disabled={page >= count} onClick={() => go(page + 1)} className="text-ink-2" data-testid="artist-page-next" />
        </PaginationItem>
      </PaginationContent>
      <label className="flex items-center gap-1.5 text-[12px] text-ink-2">
        {tr('artists.artistsPage.goTo')}
        <Input
          value={jump}
          onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && jump) {
              go(Number(jump))
              setJump('')
            } else if (e.key === 'Escape') setJump('')
          }}
          onBlur={() => setJump('')}
          inputMode="numeric"
          aria-label={tr('artists.artistsPage.goToPage')}
          className="h-7 w-14 px-1.5 text-center text-[12px]"
          data-testid="artist-page-jump"
        />
        {tr('artists.artistsPage.page2')}
      </label>
    </Pagination>
  )
}

const seen = new Map<Element, (v: boolean) => void>()
let io: IntersectionObserver | null = null
function useInView(ref: React.RefObject<Element | null>): boolean {
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    io ??= new IntersectionObserver((entries) => {
      for (const e of entries) seen.get(e.target)?.(e.isIntersecting)
    })
    seen.set(el, setInView)
    io.observe(el)
    return () => {
      io?.unobserve(el)
      seen.delete(el)
    }
  }, [ref])
  return inView
}

const ArtistCard = memo(function ArtistCard({
  row,
  mode,
  top,
  left,
  width,
  selected,
  tabbable,
  onSelect,
  onMove,
  onNewCollection,
}: {
  row: Row
  mode: RatingMode
  top: number
  left: number
  width: number
  selected: boolean
  tabbable: boolean
  onSelect: (name: string) => void
  onMove: (name: string, key: string) => void
  onNewCollection: (names: string[]) => void
}) {
  useTranslation()
  const { name, count, missing } = row
  const ref = useRef<HTMLElement>(null)
  const inView = useInView(ref)
  const got = useArtistPosts(name, mode, inView && !missing)
  const posts = Array.isArray(got) ? pickPosts(name, mode, got) : []
  const menu = useAfterMenu()
  const fav = useLibrary((s) => isFavArtist(s, name))
  const label = `${name}，${missing ? tr('artists.artistsPage.notFoundOnDanbooru') : tr('artists.artistsPage.posts', { v0: count.toLocaleString(), count: count })}${fav ? tr('artists.artistsPage.favorited') : ''}`
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <motion.article
          ref={ref}
          layout="position"
          transition={{ duration: 0.22, ease: EASE }}
          style={{ position: 'absolute', top, left, width }}
          role="button"
          tabIndex={tabbable ? 0 : -1}
          aria-pressed={selected}
          aria-label={label}
          onClick={() => onSelect(name)}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onSelect(name)
            } else if (e.key.startsWith('Arrow')) {
              e.preventDefault()
              onMove(name, e.key)
            }
          }}
          data-selected={selected ? '' : undefined}
          data-name={name}
          className="artist-card group flex cursor-pointer flex-col overflow-hidden rounded-lg border border-line-strong bg-work hover:border-ink-3/60"
          data-artist-card=""
          data-testid="artist-card"
        >
          <div className="relative">
            <ArtistMedia name={name} posts={posts} pool={Array.isArray(got) ? got : undefined} loading={got === undefined && !missing} failed={got === 'failed'} width={width} />
            <SelMark />
          </div>
          <StarToggle name={name} className="artist-star" testId="artist-star" />
          <div className="flex items-center gap-0.5 py-1.5 pr-1.5 pl-2.5">
            <span className="min-w-0 truncate text-[13px] text-ink-1" data-testid="artist-name">
              {name}
            </span>
            <CopyIconButton name={name} testId="artist-copy" />
            <Tip label={missing ? tr('artists.artistsPage.artistNotFoundOnDanbooru') : undefined}>
              <span className={`ml-auto shrink-0 pl-1 text-[11px] text-ink-2 tabular-nums`} data-testid="artist-card-count">
                {missing ? tr('artists.artistsPage.notFound') : count ? formatCount(count) : ''}
              </span>
            </Tip>
          </div>
        </motion.article>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-40" onCloseAutoFocus={menu.onCloseAutoFocus} data-testid="artist-card-menu">
        <ContextMenuSub>
          <ContextMenuSubTrigger className="text-[13px]" data-testid="artist-menu-collections">
            <Icon size={14} icon={FolderAddIcon} />
            {tr('artists.artistsPage.addToCollection')}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            <CollectionChecklist name={name} Item={ContextMenuCheckboxItem} Separator={ContextMenuSeparator} NewItem={ContextMenuItem} onNew={() => menu.later(() => onNewCollection([name]))} />
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    </ContextMenu>
  )
})

function CopyIconButton({ name, testId }: { name: string; testId: string }) {
  useTranslation()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          className="shrink-0 text-ink-2 hover:text-ink-1"
          onClick={(e) => {
            e.stopPropagation()
            copyText(`artist:${name}`, ` artist:${name}`)
          }}
          aria-label={tr('artists.artistsPage.copyArtist', { v0: name })}
          data-testid={testId}
        >
          <Icon icon={Copy01Icon} size={16} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tr('artists.artistsPage.copyArtist2')}{name}</TooltipContent>
    </Tooltip>
  )
}

function StarToggle({ name, className, testId }: { name: string; className: string; testId: string }) {
  useTranslation()
  const on = useLibrary((s) => isFavArtist(s, name))
  return (
    <button
      type="button"
      tabIndex={-1}
      className={className}
      onClick={(e) => {
        e.stopPropagation()
        useLibrary.getState().toggleInCollection(FAV_COLLECTION, name)
      }}
      aria-label={on ? tr('artists.artistsPage.removeFromFavorites', { v0: name }) : tr('artists.artistsPage.favorite', { v0: name })}
      aria-pressed={on}
      data-testid={testId}
    >
      <Icon icon={StarIcon} size={16} />
    </button>
  )
}
