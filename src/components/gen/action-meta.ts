import { t as tr } from '@/i18n'
import {
  AiBackgroundEraserIcon,
  BubbleChatCancelIcon,
  ImageAdd01Icon,
  ImagesIcon,
  ImageUpscaleIcon,
  PaintBrush01Icon,
  PaletteIcon,
  PencilLineIcon,
  PenTool03Icon,
  SmileIcon,
  SparklesIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'
import type { GenLabel, ImageAction } from '@/lib/nai-tools'
import type { GenImage } from '@/store/gen'
import { ACTION_NAME } from '@/store/image-actions'

export { ACTION_NAME }

export const ACTION_ICON: Record<ImageAction, IconSvgElement> = {
  upscale: ImageUpscaleIcon,
  enhance: SparklesIcon,
  variations: ImagesIcon,
  'bg-removal': AiBackgroundEraserIcon,
  lineart: PenTool03Icon,
  sketch: PencilLineIcon,
  colorize: PaletteIcon,
  emotion: SmileIcon,
  declutter: BubbleChatCancelIcon,
}

export const INPAINT_ICON = PaintBrush01Icon

export const ACTION_DESC: Record<ImageAction, string> = {
  get upscale() { return tr('gen.actions.upscaleDesc') },
  get enhance() { return tr('gen.actions.enhanceDesc') },
  get variations() { return tr('gen.actions.variationsDesc') },
  get 'bg-removal'() { return tr('gen.actions.removeBgDesc') },
  get lineart() { return tr('gen.actions.lineartDesc') },
  get sketch() { return tr('gen.actions.sketchDesc') },
  get colorize() { return tr('gen.actions.colorizeDesc') },
  get emotion() { return tr('gen.actions.emotionDesc') },
  get declutter() { return tr('gen.actions.declutterDesc') },
}

export const ACTION_RUNNING: Record<ImageAction, string> = {
  get upscale() { return tr('gen.actions.upscaling') },
  get enhance() { return tr('gen.actions.enhancing') },
  get variations() { return tr('gen.actions.varying') },
  get 'bg-removal'() { return tr('gen.actions.removingBg') },
  get lineart() { return tr('gen.actions.tracing') },
  get sketch() { return tr('gen.actions.sketching') },
  get colorize() { return tr('gen.actions.colorizing') },
  get emotion() { return tr('gen.actions.changingEmotion') },
  get declutter() { return tr('gen.actions.decluttering') },
}

const LABEL_ACTION: Record<Exclude<GenLabel, 'inpaint'>, ImageAction> = {
  upscale: 'upscale',
  enhanced: 'enhance',
  variations: 'variations',
  'bg-removal': 'bg-removal',
  declutter: 'declutter',
  'declutter-keep-bubbles': 'declutter',
  lineart: 'lineart',
  sketch: 'sketch',
  colorize: 'colorize',
  emotion: 'emotion',
}

export function badgeOf(img: Pick<GenImage, 'label'>): { icon: IconSvgElement; name: string } | null {
  if (!img.label) return null
  if (img.label === 'import') return { icon: ImageAdd01Icon, name: tr('editor.naiImport.import2') }
  if (img.label === 'inpaint') return { icon: INPAINT_ICON, name: tr('gen.actions.inpaint') }
  const a = LABEL_ACTION[img.label]
  return a ? { icon: ACTION_ICON[a], name: img.label === 'declutter-keep-bubbles' ? tr('gen.actions.declutterKeep') : ACTION_NAME[a] } : null
}

export function imageLabel(img: Pick<GenImage, 'label' | 'seed'>, version: number | undefined): string {
  const name = badgeOf(img)?.name ?? `seed ${img.seed}`
  return version === undefined ? name : `v${version} ${name}`
}

export function runningText(action: ImageAction, progress: number | null): string {
  return progress === null ? `${ACTION_RUNNING[action]}…` : `${ACTION_RUNNING[action]} ${Math.round(progress * 100)}%`
}

export const SLIDER =
  'flex-1 **:data-[slot=slider-track]:bg-line-strong **:data-[slot=slider-range]:bg-lamp-text **:data-[slot=slider-thumb]:size-3.5 **:data-[slot=slider-thumb]:rounded-full **:data-[slot=slider-thumb]:border-lamp-text **:data-[slot=slider-thumb]:bg-lamp'
