import { t as tr } from '@/i18n'
import { exportString, newId } from './nai'
import { insertTextChunks } from './png-encode'
import { normalizeRandomSection } from './random-block'
import type { CharacterTemplate, SectionTemplate } from '@/store/library'
import { SECTION_COLORS, type Chip, type ChipType, type Gender, type GenderExtra, type Interaction, type Section, type SectionColor } from '@/types'

/** PNG text keyword holding the card JSON. */
export const CARD_KEY = 'tincture'
export const CARD_FORMAT = 'tincture-template'
export const CARD_VERSION = 1
/** Embedded template images are prepared WebP (long edge 1024); reject anything far beyond that. */
const IMAGE_LIMIT = 8 * 1024 * 1024

export type CardKind = 'character' | 'section'
export type CardCharacter = Omit<CharacterTemplate, 'id' | 'createdAt' | 'imageKey'>
export type CardSection = Omit<SectionTemplate, 'id' | 'createdAt' | 'imageKey'>
export type ParsedCard = { kind: 'character'; template: CardCharacter; image?: string } | { kind: 'section'; template: CardSection; image?: string }

const COLORS = Object.keys(SECTION_COLORS) as SectionColor[]
const CHIP_TYPES: ChipType[] = ['tag', 'artist', 'meta', 'year', 'text', 'interaction', 'textrender']
const INTERACTIONS: Interaction[] = ['source', 'target', 'mutual']
const GENDERS: Gender[] = ['female', 'male', 'other']

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown) => (typeof v === 'string' ? v : undefined)
const colorOf = (v: unknown, fallback: SectionColor = 'slate') => (COLORS.includes(v as SectionColor) ? (v as SectionColor) : fallback)
const optText = <K extends string>(key: K, v: unknown): Partial<Record<K, string>> => {
  const s = str(v)?.trim()
  return s ? ({ [key]: s } as Record<K, string>) : {}
}

/** Shared cards carry no library links; the receiver has none of the referenced templates. */
function stripSection(s: Section): Section {
  const { templateId: _id, templateEdited: _edited, textMode: _text, ...rest } = s
  return rest
}

export function cardTemplate(kind: 'character', t: CharacterTemplate): CardCharacter
export function cardTemplate(kind: 'section', t: SectionTemplate): CardSection
export function cardTemplate(kind: CardKind, t: CharacterTemplate | SectionTemplate): CardCharacter | CardSection {
  const { id: _id, createdAt: _at, imageKey: _img, ...rest } = t
  if (kind === 'section') return structuredClone(rest as CardSection)
  const c = rest as CardCharacter
  return structuredClone({ ...c, prompt: c.prompt.map(stripSection), uc: c.uc.map(stripSection) })
}

export function cardJson(card: ParsedCard): string {
  return JSON.stringify({ format: CARD_FORMAT, version: CARD_VERSION, kind: card.kind, template: card.template, ...(card.image ? { image: card.image } : {}) })
}

function chipOf(v: unknown): Omit<Chip, 'id'> | null {
  if (!isObj(v) || typeof v.text !== 'string') return null
  const type = CHIP_TYPES.includes(v.type as ChipType) ? (v.type as ChipType) : 'tag'
  const weight = typeof v.weight === 'number' && Number.isFinite(v.weight) ? v.weight : 1
  const interaction = INTERACTIONS.includes(v.interaction as Interaction) ? { interaction: v.interaction as Interaction } : {}
  return { text: v.text, type, weight, disabled: v.disabled === true, ...interaction }
}

function chipsOf(v: unknown): Omit<Chip, 'id'>[] {
  return Array.isArray(v) ? v.map(chipOf).filter((c): c is Omit<Chip, 'id'> => !!c) : []
}

function sectionOf(v: unknown, color: SectionColor): Section | null {
  if (!isObj(v)) return null
  const s: Section = {
    id: newId('s'),
    name: str(v.name) ?? '',
    color: colorOf(v.color, color),
    ...(v.ownColor === true ? { ownColor: true } : {}),
    muted: v.muted === true,
    ...optText('note', v.note),
    chips: chipsOf(v.chips).map((c) => ({ ...c, id: newId('c') })),
    ...(isObj(v.random) ? { random: v.random as unknown as Section['random'] } : {}),
  }
  return normalizeRandomSection(s)
}

function sectionsOf(v: unknown, color: SectionColor): Section[] {
  return Array.isArray(v) ? v.map((x) => sectionOf(x, color)).filter((s): s is Section => !!s) : []
}

function genderExtraOf(v: unknown): GenderExtra | undefined {
  if (!isObj(v) || typeof v.name !== 'string' || !Array.isArray(v.tags)) return undefined
  const tags = v.tags.filter((t): t is string => typeof t === 'string' && !!t.trim())
  return v.name.trim() && tags.length ? { name: v.name, tags } : undefined
}

function imageOf(v: unknown): string | undefined {
  const s = str(v)
  return s && /^data:image\/(webp|png|jpeg);base64,/.test(s) && s.length < IMAGE_LIMIT * 1.4 ? s : undefined
}

/** 'newer' means a later card format; null means the text is not a usable card. */
export function parseCard(text: string): ParsedCard | 'newer' | null {
  let o: unknown
  try {
    o = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObj(o) || o.format !== CARD_FORMAT || typeof o.version !== 'number' || !isObj(o.template)) return null
  if (o.version > CARD_VERSION) return 'newer'
  const t = o.template
  const name = str(t.name)?.trim()
  if (!name) return null
  const image = imageOf(o.image)
  const color = colorOf(t.color)
  if (o.kind === 'section') {
    const template: CardSection = { name, color, chips: chipsOf(t.chips), folder: str(t.folder)?.trim() ?? '', ...optText('note', t.note) }
    return { kind: 'section', template, ...(image ? { image } : {}) }
  }
  if (o.kind !== 'character') return null
  const genderExtra = genderExtraOf(t.genderExtra)
  const template: CardCharacter = {
    name,
    gender: GENDERS.includes(t.gender as Gender) ? (t.gender as Gender) : 'other',
    ...(genderExtra ? { genderExtra } : {}),
    color,
    ...optText('note', t.note),
    ...optText('work', t.work),
    prompt: sectionsOf(t.prompt, color),
    uc: sectionsOf(t.uc, color),
  }
  return { kind: 'character', template, ...(image ? { image } : {}) }
}

/** Content key ignoring ids, timestamps, image and library links; equal keys mean the card is already in the library. */
export function cardContentKey(kind: CardKind, t: CardCharacter | CardSection | CharacterTemplate | SectionTemplate): string {
  const drop = new Set(['id', 'createdAt', 'imageKey', 'templateId', 'templateEdited', 'textMode'])
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm)
    if (isObj(v)) {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(v).sort()) {
        const val = v[k]
        if (drop.has(k) || val === undefined || val === null || val === false || val === '') continue
        out[k] = norm(val)
      }
      return out
    }
    return v
  }
  return `${kind}:${JSON.stringify(norm(t))}`
}

// ---- Drawing ----

const W = 768
const PAD = 40
const PAPER = '#fbfaf7'
const INK = '#1d1d22'
const INK2 = '#6b6b75'
const INK3 = '#9a9aa3'
const SANS = '"IBM Plex Sans", "Microsoft YaHei", "PingFang SC", sans-serif'
const MONO = '"IBM Plex Mono", Consolas, "Microsoft YaHei", monospace'
const MAX_LINES = 3
const MAX_BLOCKS = 8
const UC_HUE = 12
const BLOCK_GAP = 52
const LABEL_H = 34
const LINE_H = 32

const tone = (color: SectionColor, l: number, k = 1) => {
  const { h, c } = SECTION_COLORS[color]
  return `oklch(${l} ${(c * k).toFixed(3)} ${h})`
}

export interface CardBlock {
  label: string
  uc: boolean
  muted: boolean
  color: SectionColor
  text: string
}

/** Text printed under the image: the NAI export of each section. */
export function cardBlocks(card: ParsedCard): CardBlock[] {
  const text = (chips: Omit<Chip, 'id'>[]) => exportString([{ id: '', name: '', color: 'slate', muted: false, chips: chips.map((c) => ({ ...c, id: '' })) }])
  if (card.kind === 'section') return [{ label: '', uc: false, muted: false, color: card.template.color, text: text(card.template.chips) }]
  const t = card.template
  return [...t.prompt.map((s) => ({ s, uc: false })), ...t.uc.map((s) => ({ s, uc: true }))].map(({ s, uc }) => ({ label: s.name, uc, muted: s.muted, color: s.color, text: text(s.chips) }))
}

/** Break at ", " first, then by characters for tokens wider than a line. */
export function wrapText(measure: (s: string) => number, text: string, maxW: number, maxLines: number): string[] {
  const tokens = text.split(', ')
  const lines: string[] = []
  let line = ''
  tokens.forEach((t, i) => {
    let tok = i < tokens.length - 1 ? `${t},` : t
    const next = line ? `${line} ${tok}` : tok
    if (measure(next) <= maxW) {
      line = next
      return
    }
    if (line) lines.push(line)
    while (tok.length > 1 && measure(tok) > maxW) {
      let n = tok.length - 1
      while (n > 1 && measure(tok.slice(0, n)) > maxW) n--
      lines.push(tok.slice(0, n))
      tok = tok.slice(n)
    }
    line = tok
  })
  if (line) lines.push(line)
  if (lines.length <= maxLines) return lines
  const cut = lines.slice(0, maxLines)
  let last = cut[maxLines - 1]
  while (last && measure(`${last} …`) > maxW) last = last.slice(0, -1)
  cut[maxLines - 1] = `${last.replace(/,$/, '')} …`
  return cut
}

const GENDER_MARK: Record<Gender, string> = { female: '♀', male: '♂', other: '' }

export function cardSubtitle(card: ParsedCard): string {
  if (card.kind === 'section') return card.template.folder || tr('library.templateCard.rootFolder')
  const g = GENDER_MARK[card.template.gender]
  const work = card.template.work?.trim() || tr('library.templateCard.noAssociatedWork')
  return g ? `${g} · ${work}` : work
}

async function loadBitmap(src: Blob | undefined): Promise<ImageBitmap | null> {
  if (!src) return null
  try {
    return await createImageBitmap(src)
  } catch {
    return null
  }
}

/** Card picture: template image on top (or a color block), then name, work / folder and each section's tags. */
export async function drawCard(card: ParsedCard, image?: Blob): Promise<HTMLCanvasElement> {
  await document.fonts?.ready
  const bmp = await loadBitmap(image)
  const color = card.template.color
  const ratio = bmp ? Math.min(1.5, Math.max(0.5, bmp.height / bmp.width)) : 1
  const imgH = Math.round(W * ratio)
  const blocks = cardBlocks(card)
  const shown = blocks.slice(0, MAX_BLOCKS)

  const probe = document.createElement('canvas').getContext('2d')!
  probe.font = `24px ${MONO}`
  const measure = (s: string) => probe.measureText(s).width
  const wrapped = shown.map((b) => wrapText(measure, b.text || tr('library.templateCard.empty'), W - PAD * 2, MAX_LINES))
  const label = card.kind === 'character' ? LABEL_H : 0
  // Mirrors the baseline steps below.
  const blockH = wrapped.reduce((h, lines) => h + BLOCK_GAP + label + (lines.length - 1) * LINE_H, 0)
  const height = imgH + 10 + 72 + 48 + blockH + (blocks.length > MAX_BLOCKS ? 44 : 0) + 64 + 28

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = height
  const g = canvas.getContext('2d')!
  g.fillStyle = PAPER
  g.fillRect(0, 0, W, height)

  if (bmp) {
    const k = Math.max(W / bmp.width, imgH / bmp.height)
    const sw = W / k
    const sh = imgH / k
    g.imageSmoothingQuality = 'high'
    g.drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) * 0.3, sw, sh, 0, 0, W, imgH)
    bmp.close()
  } else {
    const gr = g.createLinearGradient(0, 0, 0, imgH)
    gr.addColorStop(0, tone(color, 0.94, 0.5))
    gr.addColorStop(1, tone(color, 0.78))
    g.fillStyle = gr
    g.fillRect(0, 0, W, imgH)
    g.fillStyle = 'rgba(255,255,255,0.92)'
    g.font = `700 ${Math.round(W * 0.28)}px ${SANS}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText([...card.template.name][0] ?? '', W / 2, imgH / 2)
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
  }
  g.fillStyle = tone(color, 0.75)
  g.fillRect(0, imgH, W, 10)

  let y = imgH + 10 + 72
  g.fillStyle = INK
  g.font = `700 50px ${SANS}`
  g.fillText(card.template.name, PAD, y, W - PAD * 2)
  y += 48
  g.fillStyle = INK2
  g.font = `28px ${SANS}`
  g.fillText(cardSubtitle(card), PAD, y, W - PAD * 2)

  shown.forEach((b, i) => {
    y += BLOCK_GAP
    if (card.kind === 'character') {
      g.font = `600 24px ${SANS}`
      g.fillStyle = b.uc ? `oklch(0.55 0.13 ${UC_HUE})` : tone(b.color, 0.55)
      g.fillText(tr('library.templateCard.blockLabel', { v0: b.uc ? tr('library.templateCard.negative') : '', v1: b.label || tr('library.templateCard.untitled'), v2: b.muted ? tr('library.templateCard.disabled') : '' }), PAD, y, W - PAD * 2)
      y += LABEL_H
    }
    g.font = `24px ${MONO}`
    g.fillStyle = b.muted || !b.text ? INK3 : '#33333a'
    wrapped[i].forEach((line, n) => {
      if (n) y += LINE_H
      g.fillText(line, PAD, y)
    })
  })
  if (blocks.length > MAX_BLOCKS) {
    y += 44
    g.fillStyle = INK3
    g.font = `22px ${SANS}`
    g.fillText(tr('library.templateCard.moreBlocks', { v0: blocks.length - MAX_BLOCKS, count: blocks.length - MAX_BLOCKS }), PAD, y)
  }
  y += 64
  g.fillStyle = INK3
  g.font = `600 22px ${MONO}`
  g.fillText('::', PAD, y)
  g.font = `22px ${SANS}`
  g.fillText(tr('library.templateCard.tinctureDropIntoTinctureToImport', { v0: (card.kind === 'character' ? tr('library.templateCard.characterTemplate') : tr('library.templateCard.blockTemplate')).toLowerCase() }), PAD + 32, y)
  return canvas
}

export async function cardPng(card: ParsedCard, image?: Blob): Promise<Blob> {
  const canvas = await drawCard(card, image)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(tr('library.templateCard.imageEncodingFailed'))
  const png = insertTextChunks(new Uint8Array(await blob.arrayBuffer()), [[CARD_KEY, cardJson(card)]])
  return new Blob([png as BlobPart], { type: 'image/png' })
}

export const cardFileName = (name: string) => `${name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || 'template'}.png`
