import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useEffect, useMemo, type ReactNode } from 'react'
import { LightboxShell } from '@/components/lightbox-shell'
import { Icon } from '@/components/icon'
import { Dialog } from '@/components/ui/dialog'
import { imageUrl, useGen, useSelectedImage, useShownHistory, type GenImage } from '@/store/gen'
import { useNai } from '@/store/nai'
import { useLightbox } from '@/store/right-panel'
import { useVersions } from '@/store/versions'
import { MissingFile } from '@/components/gallery/missing'
import { badgeOf } from './action-meta'
import { canDragOut, dragOutProps } from './drag-out'
import { historyOrder } from './history-nav'
import { transparencyStyle, useZoomPan } from './zoom-pan'

export function GenLightbox({ docId, children }: { docId: string; children: ReactNode }) {
  const open = useLightbox((s) => s.open)
  const img = useSelectedImage(docId)
  useEffect(() => {
    if (open && !img) useLightbox.setState({ open: false })
  }, [open, img])
  return (
    <Dialog open={open && !!img} onOpenChange={(open) => useLightbox.setState({ open })}>
      {children}
      {img && <Body docId={docId} />}
    </Dialog>
  )
}

function Stage({ img, onClose, testId }: { img: GenImage; onClose: () => void; testId: string }) {
  const { box, fit, transform, handlers, moved, zoomed } = useZoomPan({ wheel: true, drag: true, dragOutAtFit: canDragOut })
  const bg = useNai((s) => s.transparencyBg)
  const color = useNai((s) => s.transparencyColor)
  return (
    <div
      ref={box}
      className="absolute inset-0 overflow-hidden"
      {...handlers}
      onClick={(e) => !moved.current && !(e.target as HTMLElement).closest('img') && onClose()}
      data-testid={`${testId}-stage`}
    >
      <div ref={fit} className="absolute inset-[6dvh_6vw] grid place-items-center" style={{ containerType: 'size' }}>
        <img
          src={imageUrl(img)}
          alt=""
          draggable={false}
          {...(zoomed ? {} : dragOutProps(() => [img]))}
          className="max-w-none animate-in rounded-sm duration-150 fade-in-0 select-none"
          style={{
            aspectRatio: `${img.width} / ${img.height}`,
            width: `min(100cqw, calc(100cqh * ${(img.width / img.height).toFixed(5)}), ${img.width}px)`,
            ...transparencyStyle(bg, color),
            transform,
          }}
          data-testid={`${testId}-image`}
          data-id={img.id}
        />
      </div>
    </div>
  )
}

function Body({ docId }: { docId: string }) {
  useTranslation()
  const img = useSelectedImage(docId)!
  const list = useShownHistory(docId)
  const versions = useVersions((s) => s.byDoc[docId])
  const order = useMemo(() => historyOrder(list ?? [], versions), [list, versions])
  const at = order.findIndex((x) => x.id === img.id)
  const v = img.versionId ? versions?.find((x) => x.id === img.versionId) : undefined
  const badge = badgeOf(img)
  return (
    <LightboxContent
      items={order}
      at={at}
      onPick={(next) => useGen.getState().select(docId, next.id)}
      onClose={() => useLightbox.setState({ open: false })}
      caption={
        <>
          {v && <span className="font-semibold">v{v.n}</span>}
          {badge && (
            <span className="flex items-center gap-1">
              <Icon icon={badge.icon} size={14} />
              {badge.name}
            </span>
          )}
        </>
      }
    />
  )
}

export function LightboxContent({ items, at, onPick, onClose, caption, testId = 'gen-lightbox' }: { items: GenImage[]; at: number; onPick: (img: GenImage) => void; onClose: () => void; caption?: ReactNode; testId?: string }) {
  useTranslation()
  const img = items[at]
  const n = items.length
  const step = (d: number) => {
    onPick(items[(at + d + n) % n])
  }
  if (!img) return null
  return (
    <LightboxShell
      testId={testId}
      title={tr('gen.lightbox.title')}
      description={tr('gen.lightbox.hint')}
      closeLabel={tr('shell.close')}
      className="block"
      onClose={onClose}
      onStep={n > 1 ? step : undefined}
      counter={
        <span className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded bg-black/60 px-2 py-0.5 text-[12px] whitespace-nowrap text-white tabular-nums" data-testid="lightbox-counter">
          {caption}
          <span>{at + 1} / {n}</span>
        </span>
      }
    >
      {img.missing ? (
        <div className="absolute inset-0 grid place-items-center" onClick={(e) => e.target === e.currentTarget && onClose()} data-testid={`${testId}-stage`}>
          <MissingFile dark className="h-60 w-80 bg-white/8" />
        </div>
      ) : (
        <Stage key={img.id} img={img} onClose={onClose} testId={testId} />
      )}
    </LightboxShell>
  )
}
