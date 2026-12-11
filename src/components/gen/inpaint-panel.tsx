import { useTranslation } from 'react-i18next'
import { t as tr } from '@/i18n'
import { useLayoutEffect, useRef } from 'react'
import { motion } from 'motion/react'
import { Icon } from '@/components/icon'
import { Stepper } from '@/components/stepper'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useMarks } from '@/store/gallery-marks'
import { imageUrl, useFollowing, useGen, useSelectedImage, type GenImage } from '@/store/gen'
import { endInpaint, maskOf, openInpaint, toggleSwap, useInpaint } from '@/store/inpaint'
import { useNai } from '@/store/nai'
import { INPAINT_ICON } from './action-meta'
import { paintMask } from './inpaint-editor'
import { transparencyStyle } from './zoom-pan'

/** The inpaint column (portrait sources) or row (landscape sources), including the 14px gap to the big image. */
const COLUMN_W = 112
const ROW_H = 76
const GAP = 14

/** The source of this document's inpaint state, or null when there is none or the source went to the trash. */
export function useInpaintSource(docId: string): GenImage | null {
  const src = useInpaint((s) => s.active[docId])
  const there = useGen((s) => !!src && !!s.history[docId]?.some((x) => x.id === src.id))
  const trashed = useMarks((s) => !!src && src.id in s.trash)
  return src && there && !trashed ? src : null
}

/** Portrait sources take a column on the left, landscape ones a row on top; in a narrow panel a portrait source also takes
 * the row when that leaves the big image larger. stageW/H: the image area; 28 = the big image's 14px inset on both sides. */
export function inpaintColumn(src: GenImage, stageW: number, stageH: number) {
  if (!stageW || !stageH) return src.height >= src.width
  const fit = (w: number, h: number) => Math.min(1, w / src.width, h / src.height)
  const column = fit(stageW - 28 - COLUMN_W - GAP, stageH - 28)
  const row = fit(stageW - 28, stageH - 28 - ROW_H - GAP)
  return column === row ? src.height >= src.width : column > row
}

/** True when the big image shows the source in place of the selected image. */
export function useSwapped(docId: string, src: GenImage | null, img: GenImage | null, following: boolean) {
  const on = useInpaint((s) => !!img && s.swap?.docId === docId && s.swap.sel === img.id)
  return on && !!src && !!img && src.id !== img.id && !following
}

/** The image the big image shows: the inpaint source while swapped in, else the selection. The info bar, its actions, the lightbox
 * and dragging out all follow it. */
export function useShownImage(docId: string): GenImage | null {
  const sel = useSelectedImage(docId)
  const src = useInpaintSource(docId)
  return useSwapped(docId, src, sel, useFollowing(docId)) ? src : sel
}

export function InpaintPanel({ tabId, docId, src, img, swapped, column }: { tabId: string; docId: string; src: GenImage; img: GenImage | null; swapped: boolean; column: boolean }) {
  useTranslation()
  const strength = useInpaint((s) => s.strength)
  const busy = useGen((s) => !!s.running)
  const canSwap = !!img && img.id !== src.id
  // Only images this inpaint run drew from the source are "new"; any other image swapped in gets no corner label.
  const fresh = canSwap && img?.label === 'inpaint' && img.sourceId === src.id
  const size = column ? COLUMN_W + GAP : ROW_H + GAP
  const thumb = (
    <Tip label={canSwap ? tr('gen.inpaint.swap') : null} side={column ? 'right' : 'bottom'}>
      <button
        type="button"
        className={cn(
          'relative block shrink-0 overflow-hidden rounded-sm border border-line-strong outline-none transition-[border-color] duration-150 focus-visible:ring-2 focus-visible:ring-(--accent-text)',
          canSwap ? 'cursor-pointer hover:border-ink-3' : 'cursor-default',
          column ? 'w-full' : 'h-full',
        )}
        style={{ aspectRatio: `${src.width} / ${src.height}` }}
        onClick={() => canSwap && img && toggleSwap(docId, img.id)}
        aria-label={canSwap ? tr('gen.inpaint.swap') : tr('gen.history.original')}
        aria-pressed={canSwap ? swapped : undefined}
        data-testid="inpaint-panel-thumb"
        data-swapped={swapped ? '' : undefined}
      >
        <Thumb img={src} on={!swapped} mask />
        {canSwap && img && <Thumb img={img} on={swapped} />}
        <span
          className={cn('absolute top-1 left-1 grid rounded-[4px] bg-black/60 px-1 text-[11px] leading-4 text-white transition-[opacity,visibility] duration-150', swapped && !fresh && 'invisible opacity-0')}
          data-testid="inpaint-panel-label"
        >
          <span className={cn('col-start-1 row-start-1 transition-[opacity,visibility] duration-150', swapped && 'invisible opacity-0')}>{tr('gen.history.original')}</span>
          {fresh && (
            <span className={cn('col-start-1 row-start-1 transition-[opacity,visibility] duration-150', !swapped && 'invisible opacity-0')}>{tr('gen.inpaint.newImage')}</span>
          )}
        </span>
      </button>
    </Tip>
  )
  const controls = (
    <>
      <Stepper
        label={tr('gen.inpaint.strengthShort')}
        tip={tr('gen.inpaint.strengthHint')}
        value={strength}
        min={0.01}
        max={1}
        onChange={(v) => useInpaint.setState({ strength: v })}
        testId="inpaint-panel-strength"
        className="h-7 w-full"
      />
      <div className={cn('flex gap-1.5', column && 'flex-col')}>
        <Tip label={busy ? tr('gen.page.busy') : null}>
          <span className={cn('flex', !column && 'flex-1')}>
            <Button variant="secondary" size="lg" className="w-full text-[12px] font-normal" disabled={busy} onClick={() => void openInpaint(tabId, docId, src)} data-testid="inpaint-panel-edit">
              {tr('gen.inpaint.editMask')}
            </Button>
          </span>
        </Tip>
        <Button variant="secondary" size="lg" className={cn('text-[12px] font-normal', column ? 'w-full' : 'flex-1')} onClick={() => endInpaint(docId)} data-testid="inpaint-panel-end">
          {tr('gen.inpaint.end')}
        </Button>
      </div>
    </>
  )
  const head = (
    <span className="flex shrink-0 items-center gap-1.5 text-[13px] font-semibold text-ink-1">
      <Icon icon={INPAINT_ICON} size={16} />
      {tr('gen.actions.inpaint')}
    </span>
  )
  return (
    <motion.div
      className="shrink-0 overflow-hidden"
      initial={column ? { width: 0, opacity: 0 } : { height: 0, opacity: 0 }}
      animate={column ? { width: size, opacity: 1 } : { height: size, opacity: 1 }}
      exit={column ? { width: 0, opacity: 0 } : { height: 0, opacity: 0 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      data-testid="inpaint-panel"
      data-layout={column ? 'column' : 'row'}
    >
      {column ? (
        <div className="flex flex-col gap-2 pt-3.5 pl-3.5" style={{ width: COLUMN_W + GAP }}>
          {head}
          {thumb}
          {controls}
        </div>
      ) : (
        <div className="flex items-center gap-3 px-3.5 pt-3.5" style={{ height: ROW_H + GAP }}>
          {head}
          {thumb}
          <div className="flex w-[196px] shrink-0 flex-col gap-1.5">{controls}</div>
        </div>
      )}
    </motion.div>
  )
}

/** The source with its mask, as the inpaint confirmation shows it: which image the roll redraws, and where. */
export function InpaintPreview({ src }: { src: GenImage }) {
  return (
    <span className="relative block h-24 shrink-0 self-start overflow-hidden rounded-sm border border-line-strong" style={{ aspectRatio: `${src.width} / ${src.height}` }} data-testid="gen-confirm-source">
      <Thumb img={src} on mask />
    </span>
  )
}

function Thumb({ img, on, mask }: { img: GenImage; on: boolean; mask?: boolean }) {
  const bg = useNai((s) => s.transparencyBg)
  const color = useNai((s) => s.transparencyColor)
  return (
    <span className={cn('absolute inset-0 transition-opacity duration-150', !on && 'opacity-0')}>
      <img src={imageUrl(img)} alt="" draggable={false} className="absolute inset-0 size-full object-contain select-none" style={transparencyStyle(bg, color)} />
      {mask && <MaskLayer id={img.id} />}
    </span>
  )
}

function MaskLayer({ id }: { id: string }) {
  const rev = useInpaint((s) => s.rev)
  const ref = useRef<HTMLCanvasElement>(null)
  const s = maskOf(id)
  useLayoutEffect(() => {
    if (ref.current && s) paintMask(ref.current, s.mask)
  }, [s, rev])
  if (!s) return null
  return <canvas ref={ref} width={s.mask.gw} height={s.mask.gh} className="absolute inset-0 size-full opacity-50 [image-rendering:pixelated]" data-testid="inpaint-panel-mask" />
}
