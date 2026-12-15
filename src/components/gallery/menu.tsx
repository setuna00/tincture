import { t as tr } from '@/i18n'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { ArrowUpRight01Icon, Copy01Icon, Delete02Icon, Download04Icon, FolderAddIcon, FolderRemoveIcon, Layers01Icon, LayoutTwoColumnIcon, PencilEdit02Icon, RestoreBinIcon, StarIcon } from '@hugeicons/core-free-icons'
import { useAfterMenu, type AfterMenu } from '@/components/after-menu'
import { Icon } from '@/components/icon'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import { copyImage, downloadImage, saveLabel } from '@/components/gen/image-io'
import { ImageCopyTip } from '@/components/image-copy-tip'
import { canCopyImage } from '@/lib/clipboard'
import { SORT_DEFAULT_DIR, type Entry, type SortBy, type SortDir } from '@/lib/gallery-stacks'
import { openImage, purgeImages, removeFromDir, restoreImages, toggleFav, trashImages, useGalleryUi, useMarks, usePurging } from '@/store/gallery'
import type { GenImage } from '@/store/gen'
import { usePrefs } from '@/store/prefs'
import { DirChoices } from './dirs'
import { MOD } from '@/lib/keys'
import { DIR_LABEL, enterStack, openSide, selectedStack, SORT_LABEL, useGalleryNamer } from './data'

const T = 'text-[13px]'

export function GalleryMenu({ all, entries, children }: { all: GenImage[]; entries: Entry[]; children: ReactNode }) {
  useTranslation()
  const menu = useAfterMenu()
  return (
    <ContextMenu>
      <ContextMenuTrigger
        asChild
        onContextMenu={(e) => useGalleryUi.getState().set({ menu: (e.target as HTMLElement).closest('[data-unit]') ? 'cell' : 'blank' })}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56" onCloseAutoFocus={menu.onCloseAutoFocus} data-testid="gallery-menu">
        <Items all={all} entries={entries} later={menu.later} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

function Items({ all, entries, later }: { all: GenImage[]; entries: Entry[]; later: AfterMenu['later'] }) {
  useTranslation()
  const menu = useGalleryUi((s) => s.menu)
  const selected = useGalleryUi((s) => s.selected)
  const purging = usePurging((busy) => selected.some((id) => busy.has(id)))
  const fav = useMarks((s) => s.fav)
  const trash = useMarks((s) => s.trash)
  const scope = useGalleryUi((s) => s.scope)
  const dirs = useMarks((s) => s.dirs)
  const namer = useGalleryNamer()
  if (menu === 'blank') return <BlankItems entries={entries} />
  const ids = selected
  if (!ids.length) return null
  const n = ids.length
  const one = n === 1 ? all.find((x) => x.id === ids[0]) : undefined
  if (ids.every((id) => id in trash))
    return (
      <>
        {n > 1 && <ContextMenuLabel>{tr('gallery.menu.images', { v0: n, count: n })}</ContextMenuLabel>}
        <ContextMenuItem className={T} onSelect={() => restoreImages(ids)} disabled={purging} data-testid="gallery-menu-restore">
          <Icon icon={RestoreBinIcon} size={14} />{tr('gallery.menu.restore')}</ContextMenuItem>
        <ContextMenuItem className={T} variant="destructive" onSelect={() => void purgeImages(ids)} disabled={purging} data-testid="gallery-menu-purge">
          <Icon icon={Delete02Icon} size={14} />{tr('gallery.menu.permanentlyDelete')}<ContextMenuShortcut>Del</ContextMenuShortcut>
        </ContextMenuItem>
      </>
    )
  const stack = selectedStack(entries, ids)
  const allFav = ids.every((id) => fav[id])
  const dir = scope.startsWith('dir:') ? dirs.find((d) => d.id === scope.slice(4)) : undefined
  const head = stack ? tr('gallery.menu.images2', { v0: namer.stack(stack.items, stack.cover), v1: n, count: n }) : n > 1 ? tr('gallery.menu.images', { v0: n, count: n }) : null
  return (
    <>
      {head && <ContextMenuLabel data-testid="gallery-menu-head">{head}</ContextMenuLabel>}
      {stack && (
        <ContextMenuItem className={T} onSelect={() => enterStack(stack.key)} data-testid="gallery-menu-enter">
          <Icon icon={Layers01Icon} size={14} />{tr('gallery.menu.viewAllImages', { v0: n, count: n })}<ContextMenuShortcut>↵</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      {(stack || one) && (
        <ContextMenuItem className={T} onSelect={() => void openImage(stack ? stack.cover : one!)} data-testid="gallery-menu-open">
          <Icon icon={ArrowUpRight01Icon} size={14} />{tr('gallery.menu.open')}</ContextMenuItem>
      )}
      <ContextMenuItem className={T} onSelect={() => toggleFav(ids)} data-testid="gallery-menu-fav">
        <Icon icon={StarIcon} size={14} className={allFav ? 'fav-on' : undefined} />
        {allFav ? tr('gallery.menu.removeFromFavorites') : tr('gallery.menu.favorite')}
        <ContextMenuShortcut>F</ContextMenuShortcut>
      </ContextMenuItem>
      {(stack || one) && (
        <ContextMenuItem className={T} onSelect={() => later(() => useGalleryUi.getState().set({ renamingName: true }))} data-testid="gallery-menu-rename">
          <Icon icon={PencilEdit02Icon} size={14} />{tr('gallery.menu.rename')}<ContextMenuShortcut>F2</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      {one && (
        <>
          <ImageCopyTip>
            <ContextMenuItem className={T} disabled={one.missing || !canCopyImage()} onSelect={() => void copyImage(one)} data-testid="gallery-menu-copy">
              <Icon icon={Copy01Icon} size={14} />{tr('gallery.menu.copyImage')}</ContextMenuItem>
          </ImageCopyTip>
          <ContextMenuItem className={T} disabled={one.missing} onSelect={() => void downloadImage(one)} data-testid="gallery-menu-download">
            <Icon icon={Download04Icon} size={14} />
            {saveLabel()}
          </ContextMenuItem>
        </>
      )}
      {!stack && n > 1 && (
        <ContextMenuItem className={T} onSelect={() => openSide(ids)} data-testid="gallery-menu-side">
          <Icon icon={LayoutTwoColumnIcon} size={14} />{tr('gallery.menu.viewSideBySide')}<ContextMenuShortcut>{tr('gallery.menu.shiftSpace')}</ContextMenuShortcut>
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger className={T} data-testid="gallery-menu-dirs">
          <Icon icon={FolderAddIcon} size={14} />{tr('gallery.menu.addToCollection')}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-h-80 w-48 overflow-y-auto" data-testid="gallery-menu-dirs-sub">
          <DirChoices ids={ids} Item={ContextMenuItem} Check={ContextMenuCheckboxItem} Separator={ContextMenuSeparator} later={later} />
        </ContextMenuSubContent>
      </ContextMenuSub>
      {dir && (
        <ContextMenuItem className={T} onSelect={() => removeFromDir(dir.id, ids)} data-testid="gallery-menu-dir-remove">
          <Icon icon={FolderRemoveIcon} size={14} />{tr('gallery.menu.removeFrom', { v0: dir.name })}</ContextMenuItem>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem className={T} variant="destructive" onSelect={() => void trashImages(ids)} data-testid="gallery-menu-trash">
        <Icon icon={Delete02Icon} size={14} />{tr('gallery.menu.moveToTrash')}<ContextMenuShortcut>Del</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  )
}

function BlankItems({ entries }: { entries: Entry[] }) {
  useTranslation()
  const stack = usePrefs((s) => s.galleryStack)
  const near = usePrefs((s) => s.galleryNear)
  const by = usePrefs((s) => s.gallerySortBy)
  const dir = usePrefs((s) => s.gallerySortDir)
  const set = usePrefs((s) => s.set)
  return (
    <>
      <ContextMenuCheckboxItem className={T} checked={stack} onCheckedChange={(v) => set({ galleryStack: !!v })} onSelect={(e) => e.preventDefault()} data-testid="gallery-menu-stack">{tr('gallery.menu.stackImages')}</ContextMenuCheckboxItem>
      <ContextMenuCheckboxItem className={T} checked={stack && near} disabled={!stack} onCheckedChange={(v) => set({ galleryNear: !!v })} onSelect={(e) => e.preventDefault()} data-testid="gallery-menu-near">{tr('gallery.menu.includeSimilarVersions')}</ContextMenuCheckboxItem>
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger className={T} data-testid="gallery-menu-sort">{tr('gallery.menu.sort')}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="w-36" data-testid="gallery-menu-sort-sub">
          <ContextMenuRadioGroup value={by} onValueChange={(v) => set({ gallerySortBy: v as SortBy, gallerySortDir: SORT_DEFAULT_DIR[v as SortBy] })}>
            {(['time', 'name', 'tags'] as const).map((k) => (
              <ContextMenuRadioItem key={k} className={T} value={k} onSelect={(e) => e.preventDefault()} data-testid={`gallery-menu-sort-${k}`}>
                {SORT_LABEL[k]}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
          <ContextMenuSeparator />
          <ContextMenuRadioGroup value={dir} onValueChange={(v) => set({ gallerySortDir: v as SortDir })}>
            {DIR_LABEL[by].map(([d, label]) => (
              <ContextMenuRadioItem key={d} className={T} value={d} onSelect={(e) => e.preventDefault()} data-testid={`gallery-menu-dir-${d}`}>
                {label}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSeparator />
      <ContextMenuItem
        className={T}
        disabled={!entries.length}
        onSelect={() => useGalleryUi.getState().set({ selected: entries.flatMap((e) => (e.kind === 'one' ? [e.img.id] : e.stack.items.map((x) => x.id))) })}
        data-testid="gallery-menu-all"
      >{tr('gallery.menu.selectAll')}<ContextMenuShortcut>{MOD}+A</ContextMenuShortcut>
      </ContextMenuItem>
    </>
  )
}
