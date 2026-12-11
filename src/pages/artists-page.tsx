import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { freeName } from '@/lib/names'
import { artistOverlayOpen } from '@/lib/overlay'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { confirmDelete } from '@/store/confirm'
import {
  Search01Icon,
  SidebarRightIcon,
} from '@hugeicons/core-free-icons'
import { PaneHeader } from '@/components/assistant/panel'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Switch } from '@/components/ui/switch'
import { Tip } from '@/components/tip'
import { loadAliases, popOrder, popScore, resolveRenamed, useArtistData, useArtistList, useArtistPopularity, type ArtistList } from '@/lib/artist-db'
import { isPopAlgo } from '@/lib/artist-rank'
import { pruneImages } from '@/lib/artist-image-cache'
import { fetchTopicArtists, isAbort, pruneCache } from '@/lib/danbooru-api'
import { type RatingMode } from '@/lib/danbooru-core'
import { lookupTag, TAGS } from '@/lib/tagdb'
import { useArtistNav, useArtistStatus } from '@/store/artist-nav'
import { FAV_COLLECTION, useLibrary } from '@/store/library'
import { usePrefs, type ArtistSortBy } from '@/store/prefs'
import { EASE, SORT_DEFAULT_DESC, type Row } from '@/components/artists/data'
import { ArtistDetail } from '@/components/artists/detail'
import { CollectionTabs, ArtistSort, CollectionHeader } from '@/components/artists/collections'
import { ArtistGrid, ArtistPager, PAGE_SIZE } from '@/components/artists/grid'

const nameOrders = new WeakMap<ArtistList, Int32Array>()
function nameOrder(l: ArtistList): Int32Array {
  let o = nameOrders.get(l)
  if (!o) {
    o = Int32Array.from(l.names.keys()).sort((a, b) => (l.names[a] < l.names[b] ? -1 : l.names[a] > l.names[b] ? 1 : l.counts[b] - l.counts[a]))
    nameOrders.set(l, o)
  }
  return o
}

const lowerAliases = new WeakMap<string[][], string[]>()
const norm = (s: string) => s.toLowerCase().replace(/_/g, ' ')
function nameMatches(l: ArtistList, aliases: string[][] | null, q: string): Set<number> {
  const s = norm(q.trim())
  const out = new Set<number>()
  let al: string[] | undefined
  if (aliases) {
    al = lowerAliases.get(aliases)
    if (!al) lowerAliases.set(aliases, (al = aliases.map((a) => norm(a.join('\t')))))
  }
  for (let i = 0; i < l.names.length; i++) if (l.names[i].includes(s) || al?.[i].includes(s)) out.add(i)
  return out
}

let zhIndex: Map<string, string> | null = null
function topicOf(q: string): string | null {
  const s = q.trim()
  if (!s) return null
  const t = lookupTag(norm(s))
  if (t && (t.category === 'general' || t.category === 'meta')) return t.name
  zhIndex ??= new Map(TAGS.filter((x) => (x.category === 'general' || x.category === 'meta') && x.zh && !x.old).map((x) => [x.zh, x.name]))
  return zhIndex.get(s) ?? null
}

function useTopicSearch(q: string, mode: RatingMode): { topic: string | null; names?: Set<string>; failed?: boolean } {
  const topic = topicOf(q)
  const key = topic ? `${mode}:${topic}` : ''
  const [got, setGot] = useState<{ key: string; names?: Set<string>; failed?: boolean } | null>(null)
  useEffect(() => {
    if (!topic) return
    const ac = new AbortController()
    const t = setTimeout(
      () =>
        fetchTopicArtists(topic, mode, { priority: 0, signal: ac.signal }).then(
          (names) => setGot({ key, names: new Set(names) }),
          (e) => isAbort(e) || setGot({ key, failed: true }),
        ),
      300,
    )
    return () => {
      clearTimeout(t)
      ac.abort()
    }
  }, [topic, mode, key])
  return got?.key === key ? { topic, names: got.names, failed: got.failed } : { topic }
}

export function ArtistsHint() {
  useTranslation()
  const detail = useArtistStatus((s) => s.detail)
  const zoom = useArtistStatus((s) => s.zoom)
  return (
    <span className="truncate max-sm:hidden" data-testid="status-hint" data-state={zoom ? 'artists-zoom' : detail ? 'artists-detail' : 'artists'}>
      {zoom ? tr('artists.artistsPage.previousNextEscClose') : tr('artists.artistsPage.clickViewDetailsFFavoriteRightClickAddTo', { v0: detail ? tr('artists.artistsPage.clickImageViewLargerEscCloseDetails') : '' })}
    </span>
  )
}

export function ArtistsPage() {
  useTranslation()
  const list = useArtistList()
  const aliases = useArtistData((s) => s.aliases)
  const [nav] = useState(() => useArtistNav.getState())
  useEffect(() => useArtistNav.setState({ open: null, collection: null }), [])
  const [q, setQ] = useState(nav.open ?? '')
  const dq = useDeferredValue(q)
  const [view, setView] = useState(nav.collection ?? 'all')
  const [selected, setSelected] = useState<string | null>(nav.open)
  const [fresh, setFresh] = useState<string | null>(nav.collection)
  const [missing, setMissing] = useState<Set<string>>(() => new Set())
  const nsfwAllowed = usePrefs((s) => s.nsfw !== 'off')
  const artistNsfw = usePrefs((s) => s.artistNsfw)
  // The switch flips at once and the cards follow in an interruptible render, so a page of them never freezes the window.
  const nsfw = useDeferredValue(nsfwAllowed && artistNsfw)
  const sort = usePrefs((s) => s.artistSort)
  const collections = useLibrary((s) => s.artistCollections)
  const mode: RatingMode = nsfw ? 'all' : 'sfw'
  const pop = useArtistPopularity()

  const coll = view === 'all' ? undefined : collections.find((c) => c.id === view)
  const viewId = coll ? view : 'all'
  const sortBy: ArtistSortBy = sort.by === 'added' && !coll ? 'count' : sort.by
  const desc = sort.by === sortBy ? sort.desc : SORT_DEFAULT_DESC[sortBy]

  useEffect(() => {
    const t = setTimeout(() => {
      const inColl = new Set(useLibrary.getState().artistCollections.flatMap((c) => c.items.map((x) => x.name)))
      void pruneImages((n) => inColl.has(n)).then((left) => pruneCache((n) => inColl.has(n) || left.has(n)))
    }, 5000)
    return () => clearTimeout(t)
  }, [])
  const collNames = useMemo(() => [...new Set(collections.flatMap((c) => c.items.map((x) => x.name)))].sort().join('\n'), [collections])
  useEffect(() => {
    if (!list) return
    const names = collNames.split('\n').filter((n) => n && !list.index.has(n))
    if (!names.length) return
    let alive = true
    void resolveRenamed(names, (from, to) => useLibrary.getState().renameArtist(from, to)).then((m) => alive && setMissing(m))
    return () => {
      alive = false
    }
  }, [list, collNames])

  const topic = useTopicSearch(dq, mode)
  const hidden = useCallback((name: string) => !nsfw && !!list && list.nsfwOnly.has(list.index.get(name) ?? -1), [nsfw, list])
  const ready = !!list && (!isPopAlgo(sortBy) || !!pop)
  const rows = useMemo((): Row[] => {
    if (!list || (isPopAlgo(sortBy) && !pop)) return []
    const scoreOf = (i: number) => (isPopAlgo(sortBy) && pop ? popScore(pop, sortBy, mode, i) : list.counts[i])
    const matched = dq.trim() ? nameMatches(list, aliases, dq) : null
    if (matched && topic.names) for (const n of topic.names) if (list.index.has(n)) matched.add(list.index.get(n)!)
    const keep = (i: number) => (nsfw || !list.nsfwOnly.has(i)) && (!matched || matched.has(i))
    if (coll) {
      const dir = desc ? -1 : 1
      return coll.items
        .flatMap((x): (Row & { at: number; score: number | null })[] => {
          const i = list.index.get(x.name)
          if (i === undefined) return !matched || norm(x.name).includes(norm(dq.trim())) ? [{ name: x.name, count: 0, missing: missing.has(x.name), at: x.addedAt, score: null }] : []
          return keep(i) ? [{ name: x.name, count: list.counts[i], at: x.addedAt, score: scoreOf(i) }] : []
        })
        .sort(
          (a, b) =>
            (sortBy === 'name' || sortBy === 'added' ? 0 : Number(a.score === null) - Number(b.score === null)) ||
            (sortBy === 'name' ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : sortBy === 'added' ? a.at - b.at : (a.score ?? 0) - (b.score ?? 0)) * dir ||
            b.count - a.count,
        )
    }
    const out: Row[] = []
    const push = (i: number) => keep(i) && out.push({ name: list.names[i], count: list.counts[i] })
    if (sortBy === 'name') {
      const o = nameOrder(list)
      if (desc) for (let k = o.length - 1; k >= 0; k--) push(o[k])
      else for (let k = 0; k < o.length; k++) push(o[k])
    } else if (isPopAlgo(sortBy) && pop) {
      const o = popOrder(pop, sortBy, mode)
      if (desc) for (let k = 0; k < o.length; k++) push(o[k])
      else for (let k = o.length - 1; k >= 0; k--) push(o[k])
      for (let i = 0; i < list.names.length; i++) if (scoreOf(i) === null) push(i)
    } else if (desc) for (let i = 0; i < list.names.length; i++) push(i)
    else for (let i = list.names.length - 1; i >= 0; i--) push(i)
    return out
  }, [list, pop, mode, aliases, dq, topic.names, nsfw, coll, sortBy, desc, missing])
  const current = selected ? rows.find((r) => r.name === selected) ?? (list?.index.has(selected) ? { name: selected, count: list.counts[list.index.get(selected)!] } : undefined) : undefined
  const currentName = current?.name
  useEffect(() => {
    if (ready && selected && !currentName) setSelected(null)
  }, [ready, selected, currentName])
  const detailOpen = !!current
  useEffect(() => {
    useArtistStatus.setState({ detail: detailOpen })
    return () => { useArtistStatus.setState({ detail: false }) }
  }, [detailOpen])
  const pageKey = `${viewId}|${sortBy}|${desc}|${dq}|${nsfw}`
  const [pageAt, setPageAt] = useState({ key: pageKey, page: 1 })
  if (pageAt.key !== pageKey) setPageAt({ key: pageKey, page: 1 })
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const page = Math.min(pageAt.key === pageKey ? pageAt.page : 1, pageCount)
  const pageRows = useMemo(() => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [rows, page])

  const newCollection = useCallback((names: string[] = []) => {
    const lib = useLibrary.getState()
    const c = lib.createCollection(freeName(tr('artists.artistsPage.untitledCollection'), lib.artistCollections.map((c) => c.title)), names)
    setView(c.id)
    setFresh(c.id)
  }, [])
  const onSelect = useCallback((name: string) => setSelected((s) => (s === name ? null : name)), [])
  const toggleNsfw = (on: boolean) => {
    usePrefs.getState().set({ artistNsfw: on })
    if (!on && selected && list?.nsfwOnly.has(list.index.get(selected) ?? -1)) setSelected(null)
  }
  const removeCollection = async (id: string) => {
    const c = useLibrary.getState().artistCollections.find((x) => x.id === id)
    if (!c) return
    const body = tr('artists.artistsPage.artistsRemovedFromThisCollectionTheArtistsThemselvesAre', { v0: c.items.length })
    if (!(await confirmDelete({ title: tr('artists.artistsPage.deleteCollection', { v0: c.title }), body, action: tr('artists.artistsPage.deleteCollection2') }))) return
    const r = useLibrary.getState().removeCollection(id)
    if (!r) return
    setView('all')
    toast(tr('artists.artistsPage.deletedCollection', { v0: r.c.title }), {
      action: {
        label: tr('artists.artistsPage.undo'),
        onClick: () => {
          useLibrary.getState().restoreCollection(r.c, r.index)
          setView(r.c.id)
        },
      },
    })
  }

  useEffect(() => {
    if (!selected) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]') || artistOverlayOpen()) return
      setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'f' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || e.defaultPrevented) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]') || artistOverlayOpen()) return
      const name = t.closest<HTMLElement>('[data-artist-card]')?.dataset.name ?? currentName
      if (!name) return
      e.preventDefault()
      useLibrary.getState().toggleInCollection(FAV_COLLECTION, name)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [currentName])

  const scrollRoot = useRef<HTMLDivElement>(null)
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setScrollEl(scrollRoot.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null), [])
  // The header stays put, so the collection, sort and search can change mid-list: new results start at the top.
  useLayoutEffect(() => {
    scrollEl?.scrollTo({ top: 0 })
  }, [scrollEl, pageKey])
  const goPage = (p: number) => {
    setPageAt({ key: pageKey, page: p })
    scrollEl?.scrollTo({ top: 0 })
  }

  const searchingTopic = !!dq.trim() && !!topic.topic && !topic.names && !topic.failed
  const empty =
    coll?.id === FAV_COLLECTION && !coll.items.length
      ? { title: tr('artists.artistsPage.noFavoriteArtists'), sub: tr('artists.artistsPage.selectAnArtistAndPressFToFavorite') }
      : coll && !coll.items.length
        ? { title: tr('artists.artistsPage.noArtistsInThisCollection'), sub: tr('artists.artistsPage.rightClickACardAndSelectAddToCollection') }
        : dq.trim()
          ? { title: tr('artists.artistsPage.noArtistsMatching', { v0: dq.trim() }), sub: null }
          : { title: tr('artists.artistsPage.noArtists'), sub: null }

  return (
    <div className="flex h-full min-h-0" data-testid="artists-page">
      <div className="flex min-w-0 flex-1 flex-col bg-work">
        <header className="app-drag flex shrink-0 flex-col gap-3 px-8 pt-7 pb-3 max-md:px-4">
          <div className="flex items-baseline gap-3">
            <h1 className="text-[17px] font-semibold">{tr('artists.artistsPage.artistLibrary')}</h1>
            <span className="text-[12px] text-ink-2 tabular-nums" data-testid="artist-count">
              {!ready
                ? ''
                : searchingTopic
                  ? tr('artists.artistsPage.findingArtistsWhoOftenDraw', { v0: dq.trim() })
                  : topic.failed && dq.trim()
                    ? tr('artists.artistsPage.artistsCannotSearchBySubject', { v0: rows.length.toLocaleString(), v1: dq.trim(), count: rows.length })
                    : tr('artists.artistsPage.artistsImagesAndSubjectsFromDanbooru', { v0: rows.length.toLocaleString(), count: rows.length })}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <CollectionTabs view={viewId} onView={setView} collections={collections} hidden={hidden} onNew={() => newCollection()} />
            <div className="ml-auto flex shrink-0 items-center gap-3 max-md:w-full">
              {nsfwAllowed && (
                <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-ink-2">
                  <Switch size="sm" checked={artistNsfw} onCheckedChange={toggleNsfw} data-testid="artist-nsfw" />
                  {tr('artists.artistsPage.showNsfw')}
                </label>
              )}
              <ArtistSort by={sortBy} desc={desc} withAdded={!!coll} />
              <div className="relative w-60 max-md:flex-1">
                <Icon icon={Search01Icon} size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-ink-3" />
                <Input className="pl-8" placeholder={tr('artists.artistsPage.searchNamesAliasesSubjects')} value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => void loadAliases().catch(() => {})} data-testid="artist-search" />
              </div>
            </div>
          </div>
        </header>
        <ScrollArea ref={scrollRoot} className={`min-h-0 flex-1 ${!ready || !rows.length ? '[&_[data-slot=scroll-area-viewport]>div]:h-full' : ''}`}>
          <div className="flex min-h-full flex-col gap-5 px-8 pt-2 pb-7 max-md:px-4">
            {coll && coll.id !== FAV_COLLECTION && (
              <CollectionHeader key={coll.id} c={coll} editTitle={fresh === coll.id} onEdited={() => setFresh(null)} onRemove={() => void removeCollection(coll.id)} />
            )}
            {!ready ? (
              <p className="m-auto text-center text-[13px] text-ink-3" data-testid="artist-list-loading">
                {tr('artists.artistsPage.loading')}
              </p>
            ) : rows.length > 0 ? (
              <>
                <ArtistGrid key={page} rows={pageRows} mode={mode} selected={selected} scrollEl={scrollEl} onSelect={onSelect} onPick={setSelected} onNewCollection={newCollection} />
                <ArtistPager page={page} count={pageCount} onPage={goPage} />
              </>
            ) : (
              !searchingTopic && (
                <div className="page-in m-auto flex flex-col items-center gap-2 pb-16 text-center" data-testid="artist-empty">
                  <p className="text-[13px] text-ink-2">{empty.title}</p>
                  {empty.sub && <p className="text-[12px] text-ink-2">{empty.sub}</p>}
                </div>
              )
            )}
          </div>
        </ScrollArea>
      </div>
      <AnimatePresence>
        {current && (
          <motion.aside
            key="artist-detail"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 16 }}
            transition={{ duration: 0.18, ease: EASE }}
            className="flex w-(--artist-detail-w) shrink-0 flex-col border-l border-line bg-shell"
            data-testid="artist-detail"
          >
            <PaneHeader title={tr('artists.artistsPage.artist')} corner>
              <Tip label={tr('artists.artistsPage.collapseRightPanel')}>
                <Button variant="ghost" size="icon-sm" className="text-ink-2" onClick={() => setSelected(null)} aria-label={tr('artists.artistsPage.collapseRightPanel')} data-testid="artist-detail-close">
                  <Icon icon={SidebarRightIcon} size={16} />
                </Button>
              </Tip>
            </PaneHeader>
            <ScrollArea className="min-h-0 flex-1">
              <ArtistDetail key={current.name} row={current} mode={mode} onTopic={setQ} onNewCollection={() => newCollection([current.name])} />
            </ScrollArea>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  )
}
