import { t as tr } from '@/i18n'
import { sameName } from '@/lib/names'
import { create } from 'zustand'
import { toast } from 'sonner'
import { cardContentKey, cardFileName, cardPng, cardTemplate, parseCard, type CardKind, type ParsedCard } from '@/lib/template-card'
import { prepareImage, saveTemplateImage, templateImageBlob } from '@/lib/template-images'
import { useLibrary } from './library'

const KIND_LABEL: Record<CardKind, string> = { get character() { return tr('library.templateCard.characterTemplate') }, get section() { return tr('library.templateCard.blockTemplate') } }

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

export async function exportTemplateCard(kind: CardKind, id: string) {
  const lib = useLibrary.getState()
  const char = kind === 'character' ? lib.characterTemplates.find((x) => x.id === id) : undefined
  const sec = kind === 'section' ? lib.sectionTemplates.find((x) => x.id === id) : undefined
  const t = char ?? sec
  if (!t) return
  try {
    const image = await templateImageBlob(t.imageKey).catch(() => undefined)
    const card: ParsedCard = char ? { kind: 'character', template: cardTemplate('character', char) } : { kind: 'section', template: cardTemplate('section', sec!) }
    if (image) card.image = await blobToDataUrl(image)
    const png = await cardPng(card, image)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(png)
    a.download = cardFileName(t.name)
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  } catch {
    toast.error(tr('library.templateCard.cannotExportImage'))
  }
}

export interface PendingCard {
  file: File
  url: string
  card: ParsedCard
}
export const useCardImport = create<{ pending: PendingCard | null; open: boolean }>(() => ({ pending: null, open: false }))
export const closeCardImport = () => useCardImport.setState({ open: false })

/** Returns false when the text is not a usable card, so the caller treats the file as an ordinary image. */
export function openCardImport(file: File, text: string): boolean {
  const card = parseCard(text)
  if (!card) return false
  if (card === 'newer') {
    toast.error(tr('library.templateCard.cannotImportTemplateCard'), { description: tr('library.templateCard.pleaseUpdateTincture') })
    return true
  }
  const prev = useCardImport.getState().pending
  if (prev) URL.revokeObjectURL(prev.url)
  useCardImport.setState({ pending: { file, url: URL.createObjectURL(file), card }, open: true })
  return true
}

export type CardClash = 'same' | 'name' | null

export function cardClash(card: ParsedCard, lib = useLibrary.getState()): CardClash {
  const list = card.kind === 'character' ? lib.characterTemplates : lib.sectionTemplates
  const key = cardContentKey(card.kind, card.template)
  if (list.some((t) => cardContentKey(card.kind, t) === key)) return 'same'
  return list.some((t) => sameName(t.name, card.template.name)) ? 'name' : null
}

export async function importPendingCard() {
  const p = useCardImport.getState().pending
  if (!p || cardClash(p.card) === 'same') return
  closeCardImport()
  let imageKey: string | undefined
  if (p.card.image) {
    try {
      imageKey = await saveTemplateImage(await prepareImage(await fetch(p.card.image).then((r) => r.blob())))
    } catch {
      imageKey = undefined
    }
  }
  const lib = useLibrary.getState()
  const withImage = imageKey ? { imageKey } : {}
  const { kind } = p.card
  const tpl = p.card.kind === 'character' ? lib.saveCharacterTemplate({ ...p.card.template, ...withImage }) : lib.saveSectionTemplate({ ...p.card.template, ...withImage })
  const undo = () => (kind === 'character' ? useLibrary.getState().removeCharacterTemplate(tpl.id) : useLibrary.getState().removeSectionTemplate(tpl.id))
  toast(tr('library.templateCard.imported', { v0: KIND_LABEL[kind].toLowerCase(), v1: tpl.name }), { action: { label: tr('library.templateCard.undo'), onClick: undo } })
}

export const cardKindLabel = (kind: CardKind) => KIND_LABEL[kind]
