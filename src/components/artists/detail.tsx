import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useState } from 'react'
import {
  LinkSquare02Icon,
} from '@hugeicons/core-free-icons'
import { SubSection } from '@/components/assistant/panel'
import { CollectionsButton, FavButton, GalleryImg, Lightbox } from '@/components/artist-media'
import { CopyButton } from '@/components/copy-button'
import { ChipFace, chipAttrs } from '@/components/editor/chip-face'
import { Icon } from '@/components/icon'
import { Button } from '@/components/ui/button'
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious, type CarouselApi } from '@/components/ui/carousel'
import { Textarea } from '@/components/ui/textarea'
import { Tip } from '@/components/tip'
import { useArtistData, useArtistDetail, useArtistPosts } from '@/lib/artist-db'
import { saveGalleryRest } from '@/lib/artist-image-cache'
import { artistLinks, coverFirstPosts, isNsfwMain, type DanbooruPost, type RatingMode } from '@/lib/danbooru-core'
import { lookupTag } from '@/lib/tagdb'
import { useArtistStatus } from '@/store/artist-nav'
import { useDraftField } from '@/components/draft-field'
import { useLibrary } from '@/store/library'
import type { Chip } from '@/types'
import type { Row } from '@/components/artists/data'

export function ArtistDetail({ row, mode, onTopic, onNewCollection }: { row: Row; mode: RatingMode; onTopic: (t: string) => void; onNewCollection: () => void }) {
  useTranslation()
  const { name, count, missing } = row
  const got = useArtistPosts(name, mode, !missing, 0)
  const detail = useArtistDetail(name, mode)
  useEffect(() => {
    if (Array.isArray(got)) void saveGalleryRest(coverFirstPosts(name, mode, got).slice(3), name)
  }, [got, name, mode])
  const otherNames = useArtistData((s) => {
    const i = s.list?.index.get(name)
    return i === undefined ? undefined : s.aliases?.[i]
  })
  const loading = <p className="text-[11px] text-ink-3">{tr('artists.artistsPage.loading')}</p>
  return (
    <div className="detail-swap flex flex-col px-3 pt-3 pb-6">
      <div className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-[16px] leading-7 font-semibold tracking-[-0.005em] break-words text-ink-1" data-testid="artist-detail-name">
            <span className="font-mono text-[13px] font-normal text-ink-2">artist:</span>
            {name}
          </h2>
          <div className="flex shrink-0 items-center gap-1">
            <CopyButton text={`artist:${name}`} what={` artist:${name}`} size="default" testId="artist-detail-copy" />
            <FavButton name={name} testId="artist-detail-star" hotkey="F" />
            <CollectionsButton name={name} testId="artist-detail-collections" onNewCollection={onNewCollection} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {missing ? <span className="meta-chip">{tr('artists.artistsPage.notFoundOnDanbooru')}</span> : <span className="meta-chip tabular-nums">{tr('artists.artistsPage.posts', { v0: count.toLocaleString(), count })}</span>}
          {detail.nsfwCount !== undefined && isNsfwMain(count, detail.nsfwCount) && <span className="detail-swap meta-chip">{tr('artists.artistsPage.mostlyNSFW')}</span>}
        </div>
        {otherNames && otherNames.length > 0 && <OtherNames names={otherNames} />}
      </div>
      <div className="mt-3">
        <Gallery name={name} posts={Array.isArray(got) ? coverFirstPosts(name, mode, got) : got} />
      </div>
      <div className="my-4 border-t border-line" />
      <div className="flex flex-col gap-4">
        <SubSection id="artist-sec-topics" title={tr('artists.artistsPage.frequentSubjects')} hint={detail.topics?.length ? tr('artists.artistsPage.clickToFindArtistsBySubject') : undefined}>
          {detail.topics ? (
            detail.topics.length ? (
              <div className="detail-swap flex flex-wrap gap-1.5" data-testid="artist-topics">
                {detail.topics.map((t) => (
                  <TopicChip key={t} tag={t} onClick={() => onTopic(t)} />
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-ink-2">{tr('artists.artistsPage.none')}</p>
            )
          ) : missing ? (
            <p className="text-[11px] text-ink-2">{tr('artists.artistsPage.none')}</p>
          ) : detail.topicsFailed ? (
            <p className="text-[11px] text-ink-2" data-testid="artist-topics-failed">
              {tr('artists.artistsPage.cannotConnectToDanbooru')}
            </p>
          ) : (
            loading
          )}
        </SubSection>
        <Links name={name} urls={detail.urls ?? []} />
        <Note name={name} />
      </div>
    </div>
  )
}

function TopicChip({ tag, onClick }: { tag: string; onClick: () => void }) {
  useTranslation()
  const c: Chip = { id: tag, text: tag, type: 'tag', weight: 1, disabled: false }
  return (
    <Tip label={tr('artists.artistsPage.findArtistsWhoOftenDraw', { v0: tag })}>
      <button
        type="button"
        className="chip alt-chip"
        {...chipAttrs(c)}
        data-cat={lookupTag(tag)?.category ?? 'general'}
        data-unknown={undefined}
        data-chip-id={undefined}
        onClick={onClick}
        data-testid="artist-topic"
      >
        <ChipFace chip={c} />
      </button>
    </Tip>
  )
}

function OtherNames({ names }: { names: string[] }) {
  useTranslation()
  const [all, setAll] = useState(false)
  const LIMIT = 6
  const list = all ? names : names.slice(0, LIMIT)
  return (
    <p className="text-[12px] leading-relaxed break-words text-ink-2" data-testid="artist-other-names">
      {list.map((n) => n.replace(/_/g, ' ')).join(' · ')}
      {names.length > LIMIT && (
        <button type="button" className="ml-1.5 text-ink-2 hover:text-ink-1" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? tr('artists.artistsPage.collapse') : tr('artists.artistsPage.namesInTotal', { v0: names.length })}
        </button>
      )}
    </p>
  )
}

function Gallery({ name, posts }: { name: string; posts: DanbooruPost[] | 'failed' | undefined }) {
  useTranslation()
  if (posts === undefined)
    return (
      <div className="grid aspect-[4/5] place-items-center rounded-md bg-surface-2 text-[12px] text-ink-2" data-testid="artist-gallery-loading">
        {tr('artists.artistsPage.loading')}
      </div>
    )
  if (posts === 'failed') return <div className="grid aspect-[4/5] place-items-center rounded-md bg-surface-2 text-[12px] text-ink-2">{tr('artists.artistsPage.cannotConnectToDanbooruTryAgainLater')}</div>
  if (!posts.length) return <div className="grid aspect-[4/5] place-items-center rounded-md bg-surface-2 text-[12px] text-ink-2">{tr('artists.artistsPage.noPostsWithThisRatingOnDanbooru')}</div>
  return <GalleryCarousel name={name} posts={posts} />
}

function GalleryCarousel({ name, posts }: { name: string; posts: DanbooruPost[] }) {
  useTranslation()
  const [api, setApi] = useState<CarouselApi>()
  const [index, setIndex] = useState(0)
  const [zoom, setZoom] = useState<number | null>(null)
  const zoomOpen = zoom !== null
  useEffect(() => {
    useArtistStatus.setState({ zoom: zoomOpen })
    return () => { useArtistStatus.setState({ zoom: false }) }
  }, [zoomOpen])
  const [seenSlides, setSeen] = useState<Set<number>>(() => new Set([0, 1]))
  useEffect(() => {
    if (!api) return
    const onSelect = () => {
      const i = api.selectedScrollSnap()
      const n = api.scrollSnapList().length
      setIndex(i)
      setSeen((s) => (s.has(i) && s.has((i + 1) % n) && s.has((i - 1 + n) % n) ? s : new Set([...s, i, (i + 1) % n, (i - 1 + n) % n])))
    }
    onSelect()
    api.on('select', onSelect).on('reInit', onSelect)
    return () => {
      api.off('select', onSelect).off('reInit', onSelect)
    }
  }, [api])
  const go = (to: number | 'prev' | 'next') => {
    if (!api) return
    if (to === 'prev') api.scrollPrev()
    else if (to === 'next') api.scrollNext()
    else api.scrollTo(to)
  }
  const openZoom = (i: number) => setZoom(i)
  const closeZoom = (i: number) => {
    setZoom(null)
    api?.scrollTo(i, true)
  }

  return (
    <section className="flex flex-col gap-2">
      <Carousel setApi={setApi} opts={{ loop: posts.length > 1 }} className="group/gallery" data-testid="artist-gallery">
        <CarouselContent className="ml-0">
          {posts.map((p, i) => (
            <CarouselItem key={p.id} className="pl-0" data-testid="artist-slide">
              <button type="button" className="relative block aspect-[4/5] w-full cursor-zoom-in overflow-hidden rounded-md bg-surface-2" onClick={() => openZoom(i)} aria-label={tr('artists.artistsPage.enlargeImage', { v0: i + 1 })}>
                {seenSlides.has(i) && <GalleryImg p={p} name={name} />}
              </button>
            </CarouselItem>
          ))}
        </CarouselContent>
        {posts.length > 1 && (
          <>
            <CarouselPrevious
              variant="secondary"
              className="left-2 opacity-0 shadow-sm transition-opacity duration-(--dur) group-hover/gallery:opacity-100 focus-visible:opacity-100"
              onClick={() => go('prev')}
              aria-label={tr('artists.artistsPage.previousImage')}
              data-testid="gallery-prev"
            />
            <CarouselNext
              variant="secondary"
              className="right-2 opacity-0 shadow-sm transition-opacity duration-(--dur) group-hover/gallery:opacity-100 focus-visible:opacity-100"
              onClick={() => go('next')}
              aria-label={tr('artists.artistsPage.nextImage')}
              data-testid="gallery-next"
            />
          </>
        )}
        <span className="pointer-events-none absolute right-2 bottom-2 rounded bg-black/55 px-1.5 py-0.5 text-[11px] text-white tabular-nums" data-testid="gallery-counter">
          {index + 1} / {posts.length}
        </span>
      </Carousel>
      {posts.length > 1 && (
        <div className="-my-1.5 flex flex-wrap justify-center" aria-hidden>
          {posts.map((p, i) => (
            <button
              key={p.id}
              type="button"
              tabIndex={-1}
              className="group/dot grid h-6 w-3 place-items-center"
              data-on={i === index ? '' : undefined}
              onClick={() => go(i)}
            >
              <span className="size-1.5 rounded-full bg-ink-3/35 transition-[background,transform] duration-(--dur) group-hover/dot:bg-ink-3 group-data-[on]/dot:scale-125 group-data-[on]/dot:bg-ink-1" />
            </button>
          ))}
        </div>
      )}
      {zoom !== null && <Lightbox name={name} posts={posts} start={zoom} onClose={closeZoom} />}
    </section>
  )
}

function Links({ name, urls }: { name: string; urls: string[] }) {
  useTranslation()
  const meta = useLibrary((s) => s.artists[name])
  const list = artistLinks(name, [...urls, meta?.pixiv, meta?.twitter, meta?.other].filter((u): u is string => !!u))
  return (
    <SubSection id="artist-sec-links" title={tr('artists.artistsPage.links')}>
      <div className="flex flex-wrap gap-1.5" data-testid="artist-links">
        {list.map((l) => (
          <Button key={l.label} variant="outline" size="sm" className="detail-swap gap-1.5 text-[12px]" asChild>
            <Tip label={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer" data-testid={l.label === 'Danbooru' ? 'artist-danbooru' : 'artist-link'}>
                <SiteIcon src={l.icon} />
                {l.label}
              </a>
            </Tip>
          </Button>
        ))}
      </div>
    </SubSection>
  )
}

function SiteIcon({ src }: { src: string }) {
  useTranslation()
  const [broken, setBroken] = useState(false)
  return broken ? <Icon icon={LinkSquare02Icon} size={14} /> : <img src={src} alt="" className="size-3.5 rounded-sm" onError={() => setBroken(true)} />
}

function Note({ name }: { name: string }) {
  useTranslation()
  const saved = useLibrary((s) => s.artists[name]?.note ?? '')
  const field = useDraftField({ value: saved, multiline: true, select: false, onCommit: (t) => useLibrary.getState().updateArtist(name, { note: t || undefined }) })
  return (
    <SubSection id="artist-sec-note" title={tr('artists.artistsPage.notes')} hint={tr('artists.artistsPage.savedLocallyOnly')}>
      <Textarea
        rows={3}
        placeholder={tr('artists.artistsPage.styleSuggestedWeights')}
        {...field.props}
        onKeyDown={(e) => {
          if (e.key === 'Escape') e.preventDefault()
          field.props.onKeyDown(e)
        }}
        className="text-[13px]"
        data-testid="artist-note"
      />
    </SubSection>
  )
}
