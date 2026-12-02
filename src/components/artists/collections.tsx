import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { nameTaken } from '@/lib/names'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Add01Icon,
  Delete02Icon,
  MoreHorizontalIcon,
  GridViewIcon,
} from '@hugeicons/core-free-icons'
import { CollectionIcon } from '@/components/artist-media'
import { SortControl } from '@/components/sort-control'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tip } from '@/components/tip'
import { ARTIST_ALGOS } from '@/lib/artist-rank'
import { useDraftField } from '@/components/draft-field'
import { FAV_COLLECTION, useLibrary, type ArtistCollection } from '@/store/library'
import { usePrefs, type ArtistSort, type ArtistSortBy } from '@/store/prefs'
import { sortLabels, SORT_DEFAULT_DESC } from '@/components/artists/data'

export function CollectionTabs({
  view,
  onView,
  collections,
  hidden,
  onNew,
}: {
  view: string
  onView: (v: string) => void
  collections: ArtistCollection[]
  hidden: (name: string) => boolean
  onNew: () => void
}) {
  useTranslation()
  const scroller = useRef<HTMLDivElement>(null)
  const [fade, setFade] = useState({ l: false, r: false })
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const update = () => {
      const l = el.scrollLeft > 1
      const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
      setFade((f) => (f.l === l && f.r === r ? f : { l, r }))
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    for (const c of el.children) ro.observe(c)
    return () => {
      el.removeEventListener('scroll', update)
      ro.disconnect()
    }
  }, [collections.length])
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    const el = scroller.current
    const t = el?.querySelector('[data-state="active"]')
    if (!el || !t) return
    const pad = 28
    const box = el.getBoundingClientRect()
    const r = t.getBoundingClientRect()
    if (r.left - pad < box.left) el.scrollLeft -= box.left - r.left + pad
    else if (r.right + pad > box.right) el.scrollLeft += r.right + pad - box.right
  }, [view, collections.length])
  return (
    <div className="flex min-w-0 flex-[1_1_320px] items-center gap-1">
      <Tabs value={view} onValueChange={onView} className="min-w-0">
        <TabsList
          ref={scroller}
          className="max-w-full justify-start overflow-x-auto rounded-md p-0.5 [scrollbar-width:none] group-data-horizontal/tabs:h-7"
          style={{ maskImage: `linear-gradient(to right, ${fade.l ? 'transparent' : '#000'}, #000 24px, #000 calc(100% - 24px), ${fade.r ? 'transparent' : '#000'})` }}
          data-testid="artist-collections"
        >
          <TabsTrigger value="all" className="flex-none gap-1 px-2.5 text-[12px]" data-testid="artist-filter-all">
            <Icon icon={GridViewIcon} size={14} />
            {tr('artists.artistsPage.all')}
          </TabsTrigger>
          {collections.map((c) => (
            <TabsTrigger key={c.id} value={c.id} className="flex-none gap-1 px-2.5 text-[12px]" data-testid={c.id === FAV_COLLECTION ? 'artist-filter-fav' : 'artist-filter-collection'}>
              <CollectionIcon id={c.id} size={12} />
              <span className="max-w-40 truncate">{c.id === FAV_COLLECTION ? tr('artists.artistMedia.favorites') : c.title}</span>
              <span className="text-[11px] text-ink-2 tabular-nums">{c.items.filter((x) => !hidden(x.name)).length}</span>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Button variant="ghost" size="sm" className="shrink-0 gap-1 text-[12px] text-ink-2 hover:text-ink-1" onClick={onNew} data-testid="artist-collection-new">
        <Icon icon={Add01Icon} size={14} />
        {tr('artists.artistsPage.newCollection')}
      </Button>
    </div>
  )
}

export function ArtistSort({ by, desc, withAdded }: { by: ArtistSortBy; desc: boolean; withAdded: boolean }) {
  useTranslation()
  const set = (patch: Partial<ArtistSort>) => usePrefs.getState().set({ artistSort: { by, desc, ...patch } })
  const options: ArtistSortBy[] = [...ARTIST_ALGOS, 'name', ...(withAdded ? (['added'] as const) : [])]
  const dirLabel =
    by === 'name' ? (desc ? 'Z → A' : 'A → Z') : by === 'added' ? (desc ? tr('artists.artistsPage.newestFirst') : tr('artists.artistsPage.oldestFirst')) : by === 'count' ? (desc ? tr('artists.artistsPage.mostPostsFirst') : tr('artists.artistsPage.fewestPostsFirst')) : desc ? tr('artists.artistsPage.mostPopularFirst') : tr('artists.artistsPage.leastPopularFirst')
  return <SortControl by={by} options={options} labels={sortLabels()} desc={desc} dirLabel={dirLabel} onBy={(v) => set({ by: v, desc: SORT_DEFAULT_DESC[v] })} onFlip={() => set({ desc: !desc })} testId="artist" />
}

export function CollectionHeader({ c, editTitle, onEdited, onRemove }: { c: ArtistCollection; editTitle: boolean; onEdited: () => void; onRemove: () => void }) {
  useTranslation()
  const update = useLibrary.getState().updateCollection
  return (
    <div className="-mt-1 flex flex-col items-start gap-0.5" data-testid="collection-header">
      <div className="flex max-w-full min-w-0 items-center gap-1">
        <InlineEdit
          value={c.title}
          autoEdit={editTitle}
          onDone={(v) => {
            onEdited()
            if (!v) return
            const clash = nameTaken(useLibrary.getState().artistCollections, v, (x) => x.title, c.id)
            if (clash) return void toast.error(tr('artists.artistsPage.aCollectionNamedAlreadyExists', { v0: clash.title }))
            update(c.id, { title: v.trim() })
          }}
          className="text-[16px] leading-7 font-semibold text-ink-1"
          label={tr('artists.artistsPage.collectionName')}
          testId="collection-title"
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="shrink-0 text-ink-2" aria-label={tr('artists.artistsPage.collectionActions')} data-testid="collection-menu">
              <Icon icon={MoreHorizontalIcon} size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-36">
            <DropdownMenuItem variant="destructive" onSelect={onRemove} data-testid="collection-delete">
              <Icon size={14} icon={Delete02Icon} />
              {tr('artists.artistsPage.deleteCollection2')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <InlineEdit
        value={c.description ?? ''}
        placeholder={tr('artists.artistsPage.addDescription')}
        onDone={(v) => v !== null && update(c.id, { description: v || undefined })}
        className="text-[13px] leading-6 text-ink-2"
        label={tr('artists.artistsPage.collectionDescription')}
        testId="collection-desc"
      />
    </div>
  )
}

function InlineEdit({
  value,
  placeholder,
  autoEdit = false,
  onDone,
  className,
  label,
  testId,
}: {
  value: string
  placeholder?: string
  autoEdit?: boolean
  onDone: (v: string | null) => void
  className: string
  label: string
  testId: string
}) {
  useTranslation()
  const [editing, setEditing] = useState(autoEdit)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!editing) return
    ref.current?.focus()
    ref.current?.select()
  }, [editing])
  const field = useDraftField({
    value,
    onCommit: (t) => {
      setEditing(false)
      onDone(!t && !placeholder ? null : t)
    },
    onCancel: () => {
      setEditing(false)
      onDone(null)
    },
  })
  const box = '-mx-1.5 rounded-md border px-1.5'
  if (editing)
    return (
      <input
        ref={ref}
        placeholder={placeholder}
        aria-label={label}
        {...field.props}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.preventDefault()
          field.props.onKeyDown(e)
        }}
        className={`${box} max-w-full min-w-24 border-lamp-text [field-sizing:content] bg-work outline-none placeholder:text-ink-3 ${className}`}
        data-testid={`${testId}-input`}
      />
    )
  return (
    <Tip label={tr('artists.artistsPage.clickToEdit', { v0: label })}>
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={`${box} max-w-full truncate border-transparent text-left transition-colors duration-(--dur-fast) hover:border-line-strong ${value ? '' : '!text-ink-3'} ${className}`}
        data-testid={testId}
      >
        {value || placeholder}
      </button>
    </Tip>
  )
}
