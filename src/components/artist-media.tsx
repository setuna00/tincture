import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useState } from 'react'
import { Add01Icon, Album02Icon, CloudOffIcon, FolderAddIcon, ImageNotFound01Icon, StarIcon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/icon'
import { LightboxShell } from '@/components/lightbox-shell'
import { Button } from '@/components/ui/button'
import { ContextMenuCheckboxItem, ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { Dialog } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Tip } from '@/components/tip'
import { cardTier, galleryFits720, imageId, postMd5 } from '@/lib/artist-image-core'
import { pickLocal, saveImage, touchImage, useLocalImages, useLocalSpares } from '@/lib/artist-image-cache'
import { placeholderStyle } from '@/lib/artist-images'
import { cardCell, galleryShown, gallerySrc, postSrcSet, shownWidth, type DanbooruPost } from '@/lib/danbooru-core'
import { useAfterMenu } from '@/components/after-menu'
import { FAV_COLLECTION, isFavArtist, useLibrary } from '@/store/library'

/** Danbooru CDN rejects requests without a Referer; retain the browser default referrer policy. */
export function FadeImg({
  src,
  srcSet,
  sizes,
  alt,
  className = '',
  fallback = 'icon',
  onLoad,
  onError,
}: {
  src: string
  srcSet?: string
  sizes?: string
  alt: string
  className?: string
  fallback?: 'icon' | 'text' | 'none'
  onLoad?: () => void
  onError?: () => void
}) {
  useTranslation()
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [failed, setFailed] = useState<string | null>(null)
  if (failed === src && fallback !== 'none')
    return (
      <Tip label={tr('artists.artistMedia.cannotLoadImage')}>
        <span className={`fade-img-fail ${className}`} data-testid="img-fail">
          <Icon icon={ImageNotFound01Icon} size={fallback === 'text' ? 22 : 16} />
          {fallback === 'text' && <span>{tr('artists.artistMedia.cannotLoadImage')}</span>}
        </span>
      </Tip>
    )
  return (
    <img
      src={src}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={false}
      onLoad={() => (setState('ok'), onLoad?.())}
      onError={() => (setState('error'), setFailed(src), onError?.())}
      data-state={state}
      className={`fade-img ${className}`}
    />
  )
}

export function ArtistMedia({
  name,
  posts,
  pool,
  loading,
  failed = false,
  width,
  onOpen,
  className = '',
}: {
  name: string
  posts: DanbooruPost[]
  pool?: DanbooruPost[]
  loading: boolean
  failed?: boolean
  width: number
  onOpen?: (i: number) => void
  className?: string
}) {
  useTranslation()
  const [down, setDown] = useState<number[]>([])
  const spares = useLocalSpares(pool ?? [], posts, down.length > 0)
  let k = 0
  const cells = posts.map((p) => (down.includes(p.id) && k < spares.length ? spares[k++] : p))
  const onDown = (id: number) => setDown((d) => (d.includes(id) ? d : [...d, id]))
  if (posts.length)
    return (
      <div className={`artist-media bg-surface-2 ${className}`} data-count={posts.length} data-testid="artist-media">
        {cells.map((p, i) => {
          const [w, h] = cardCell(posts.length, i, width)
          const img = <CardImg key={p.id} p={p} name={name} w={w} h={h} onDown={onDown} />
          if (!onOpen) return img
          return (
            <button key={p.id} type="button" className="block cursor-zoom-in overflow-hidden transition-opacity duration-(--dur-fast) hover:opacity-85" onClick={() => onOpen(i)} aria-label={tr('artists.artistMedia.enlargeImage', { v0: i + 1 })} data-testid="artist-media-open">
              {img}
            </button>
          )
        })}
      </div>
    )
  if (loading) return <div className={`artist-media bg-surface-2 ${className}`} data-count={1} data-loading="" data-testid="artist-media" />
  if (failed)
    return (
      <Tip label={tr('artists.artistMedia.cannotConnectToDanbooru')}>
        <div className={`artist-media ${className}`} data-count={1} data-failed="" data-testid="artist-media">
          <span className="fade-img-fail">
            <Icon icon={CloudOffIcon} size={18} />
          </span>
        </div>
      </Tip>
    )
  return (
    <div className={`artist-media grid place-items-end p-2 text-[13px] font-bold text-white/90 ${className}`} data-count={1} data-placeholder="" style={placeholderStyle(name)} data-testid="artist-media">
      {name.slice(0, 2).toUpperCase()}
    </div>
  )
}

function CardImg({ p, name, w, h, onDown }: { p: DanbooruPost; name: string; w: number; h: number; onDown: (id: number) => void }) {
  useTranslation()
  const shown = shownWidth(p, w, h, 'cover')
  const tier = cardTier(p, shown, window.devicePixelRatio || 1)
  const md5 = postMd5(p)
  const ready = useLocalImages(md5 ? [imageId(md5, 360), imageId(md5, 720)] : [])
  const [cdnFailed, setCdnFailed] = useState(false)
  const local = md5 ? (pickLocal(md5, tier === 360 ? [360, 720] : [720]) ?? (cdnFailed ? pickLocal(md5, [360]) : undefined)) : undefined
  const localId = local?.id
  useEffect(() => {
    if (localId) touchImage(localId, name)
  }, [localId, name])
  const cls = 'h-full w-full object-cover'
  if (!ready) return <span />
  if (local) return <FadeImg src={local.url} alt="" className={cls} />
  return (
    <FadeImg
      src={p.thumb}
      srcSet={postSrcSet(p, { thumb: true, large: true })}
      sizes={`${shown}px`}
      alt=""
      className={cls}
      onLoad={() => saveImage(p, tier, name)}
      onError={() => {
        setCdnFailed(true)
        if (!md5 || !pickLocal(md5, [360, 720])) onDown(p.id)
      }}
    />
  )
}

export function GalleryImg({ p, name }: { p: DanbooruPost; name: string }) {
  useTranslation()
  const md5 = postMd5(p)
  const ready = useLocalImages(md5 ? [imageId(md5, 720), imageId(md5, 360)] : [])
  const [cdnFailed, setCdnFailed] = useState(false)
  const l720 = md5 ? pickLocal(md5, [720]) : undefined
  const local = l720 ?? (md5 && cdnFailed ? pickLocal(md5, [360]) : undefined)
  const localId = local?.id
  useEffect(() => {
    if (localId) touchImage(localId, name)
  }, [localId, name])
  const cls = 'h-full w-full object-contain'
  if (!ready) return null
  if (l720 && !galleryFits720(p, galleryShown(p), window.devicePixelRatio || 1))
    return (
      <>
        <FadeImg src={l720.url} alt="" className={`absolute inset-0 ${cls}`} fallback="text" />
        <FadeImg src={p.large} {...gallerySrc(p)} alt="" className={`absolute inset-0 ${cls}`} fallback="none" />
      </>
    )
  if (local) return <FadeImg src={local.url} alt="" className={cls} fallback="text" />
  return <FadeImg src={p.large} {...gallerySrc(p)} alt="" className={cls} fallback="text" onError={() => setCdnFailed(true)} />
}

function LightboxImages({ p }: { p: DanbooruPost }) {
  const md5 = postMd5(p)
  const ready = useLocalImages(md5 ? [imageId(md5, 720), imageId(md5, 360)] : [])
  // The underlay prefers the local copy; the sharp layer stays on the CDN and falls back to it only when the CDN fails.
  const local = ready && md5 ? pickLocal(md5, [720, 360])?.url : undefined
  const [cdnFailed, setCdnFailed] = useState(false)
  const offline = cdnFailed && !!local
  const frameW = Math.round(Math.min(window.innerWidth * 0.88, window.innerHeight * 0.88 * (p.w / p.h), p.w))
  const cls = 'absolute inset-0 h-full w-full object-contain'
  if (!ready) return null
  return (
    <>
      <img src={local ?? p.large} {...(local ? {} : gallerySrc(p))} alt="" className={cls} draggable={false} onError={() => setCdnFailed(true)} />
      <FadeImg
        src={offline ? local : (p.sample ?? p.large)}
        srcSet={offline ? undefined : postSrcSet(p, { large: true, sample: true, orig: true })}
        sizes={`${frameW}px`}
        alt=""
        className={cls}
        fallback="none"
        onError={() => setCdnFailed(true)}
      />
    </>
  )
}

export function Lightbox({ name, posts, start, onClose }: { name: string; posts: DanbooruPost[]; start: number; onClose: (i: number) => void }) {
  useTranslation()
  const [i, setI] = useState(start)
  const n = posts.length
  const p = posts[i]
  const step = (d: number) => setI((x) => (x + d + n) % n)
  const close = () => onClose(i)
  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <LightboxShell
        testId="artist-lightbox"
        title={tr('artists.artistMedia.artistPosts', { name })}
        description={tr('artists.artistMedia.leftRightBrowseImagesEscClose')}
        closeLabel={tr('artists.artistMedia.close')}
        className="grid place-items-center"
        onClick={(e) => e.target === e.currentTarget && close()}
        onClose={close}
        onStep={n > 1 ? step : undefined}
        counter={
          <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/60 px-2 py-0.5 text-[12px] text-white tabular-nums" data-testid="lightbox-counter">
            {i + 1} / {n}
          </span>
        }
      >
        <div
          key={p.id}
          className="relative overflow-hidden rounded-md"
          style={{ aspectRatio: `${p.w} / ${p.h}`, width: `min(88vw, calc(88dvh * ${p.w / p.h}), ${p.w}px)` }}
          data-testid="lightbox-frame"
        >
          <LightboxImages p={p} />
        </div>
      </LightboxShell>
    </Dialog>
  )
}

export function CollectionIcon({ id, size }: { id: string; size?: number }) {
  useTranslation()
  return <Icon icon={id === FAV_COLLECTION ? StarIcon : Album02Icon} size={size} />
}

export function CollectionChecklist({
  name,
  Item,
  Separator,
  NewItem,
  onNew,
}: {
  name: string
  Item: typeof ContextMenuCheckboxItem | typeof DropdownMenuCheckboxItem
  Separator: typeof ContextMenuSeparator | typeof DropdownMenuSeparator
  NewItem: typeof ContextMenuItem | typeof DropdownMenuItem
  onNew: () => void
}) {
  useTranslation()
  const collections = useLibrary((s) => s.artistCollections)
  return (
    <>
      {collections.map((c) => (
        <Item
          key={c.id}
          checked={c.items.some((x) => x.name === name)}
          onSelect={(e: Event) => {
            e.preventDefault()
            useLibrary.getState().toggleInCollection(c.id, name)
          }}
          className="text-[13px]"
          data-testid="collection-check"
        >
          <CollectionIcon id={c.id} />
          <span className="truncate">{c.id === FAV_COLLECTION ? tr('artists.artistMedia.favorites') : c.title}</span>
        </Item>
      ))}
      <Separator />
      <NewItem onSelect={onNew} className="text-[13px]" data-testid="collection-check-new">
        <Icon size={14} icon={Add01Icon} />
        {tr('artists.artistMedia.newCollection')}
      </NewItem>
    </>
  )
}

export function FavButton({ name, testId, hotkey }: { name: string; testId: string; hotkey?: string }) {
  useTranslation()
  const on = useLibrary((s) => isFavArtist(s, name))
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className={`size-7 ${on ? 'fav-on hover:text-(--fav)' : 'text-ink-2'}`}
          onClick={() => useLibrary.getState().toggleInCollection(FAV_COLLECTION, name)}
          aria-label={on ? tr('artists.artistMedia.removeFromFavorites', { v0: name }) : tr('artists.artistMedia.favorite', { v0: name })}
          aria-pressed={on}
          data-testid={testId}
        >
          <Icon icon={StarIcon} size={16} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {on ? tr('artists.artistMedia.removeFromFavorites2') : tr('artists.artistMedia.favorites')}
        {hotkey && `（${hotkey}）`}
      </TooltipContent>
    </Tooltip>
  )
}

export function CollectionsButton({ name, testId, onNewCollection }: { name: string; testId: string; onNewCollection: () => void }) {
  useTranslation()
  const menu = useAfterMenu()
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" className="size-7 text-ink-2" aria-label={tr('artists.artistMedia.addToCollection')} data-testid={testId}>
              <Icon icon={FolderAddIcon} size={16} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{tr('artists.artistMedia.addToCollection')}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-44" onCloseAutoFocus={menu.onCloseAutoFocus} onEscapeKeyDown={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-ink-3">{tr('artists.artistMedia.addToCollection')}</DropdownMenuLabel>
        <CollectionChecklist name={name} Item={DropdownMenuCheckboxItem} Separator={DropdownMenuSeparator} NewItem={DropdownMenuItem} onNew={() => menu.later(onNewCollection)} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
