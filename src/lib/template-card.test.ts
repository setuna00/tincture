import { describe, expect, it } from 'vitest'
import type { CharacterTemplate, SectionTemplate } from '@/store/library'
import { exampleCharacters } from '@/store/sample'
import { readPngText } from './nai-image'
import { encodePng, insertTextChunks } from './png-encode'
import { CARD_FORMAT, CARD_KEY, cardBlocks, cardContentKey, cardFileName, cardJson, cardSubtitle, cardTemplate, parseCard, wrapText, type ParsedCard } from './template-card'

const frieren = (): CharacterTemplate => {
  const c = structuredClone(exampleCharacters().芙莉莲)
  const { enabled: _e, center: _c, id: _id, templateId: _t, templateEdited: _te, ...rest } = c
  return { ...rest, work: '葬送的芙莉莲', id: 'ct1', createdAt: 5, imageKey: 'ex:frieren', prompt: rest.prompt.map((s) => ({ ...s, templateId: 'st9', templateEdited: true })) }
}

const section: SectionTemplate = {
  id: 'st1',
  name: '黄昏窗边',
  color: 'orange',
  folder: '场景/光照',
  note: '逆光',
  imageKey: 'tpl-img:x',
  createdAt: 1,
  chips: [
    { text: 'sunset', type: 'tag', weight: 1, disabled: false },
    { text: 'light rays', type: 'tag', weight: 1.2, disabled: false },
    { text: 'lens flare', type: 'tag', weight: 1, disabled: true },
  ],
}

describe('card json', () => {
  it('round-trips a character template without ids or library links', () => {
    const t = frieren()
    const card: ParsedCard = { kind: 'character', template: cardTemplate('character', t), image: 'data:image/webp;base64,AAAA' }
    const json = cardJson(card)
    const o = JSON.parse(json)
    expect(o).toMatchObject({ format: CARD_FORMAT, version: 1, kind: 'character' })
    expect(json).not.toContain('"templateId"')
    expect(json).not.toContain('imageKey')
    expect(json).not.toContain('"createdAt"')
    const back = parseCard(json)
    if (!back || back === 'newer' || back.kind !== 'character') throw new Error('not parsed')
    expect(back.image).toBe('data:image/webp;base64,AAAA')
    expect(back.template.name).toBe('芙莉莲')
    expect(back.template.gender).toBe(t.gender)
    expect(back.template.prompt.map((s) => s.chips.map((c) => c.text))).toEqual(t.prompt.map((s) => s.chips.map((c) => c.text)))
    expect(back.template.prompt[0].id).not.toBe(t.prompt[0].id)
    expect(back.template.prompt[0].templateId).toBeUndefined()
    expect(cardContentKey('character', back.template)).toBe(cardContentKey('character', t))
  })

  it('round-trips a section template', () => {
    const back = parseCard(cardJson({ kind: 'section', template: cardTemplate('section', section) }))
    if (!back || back === 'newer' || back.kind !== 'section') throw new Error('not parsed')
    expect(back.template).toEqual({ name: '黄昏窗边', color: 'orange', folder: '场景/光照', note: '逆光', chips: section.chips })
    expect(back.image).toBeUndefined()
  })

  it('rejects newer versions and junk, cleans bad fields', () => {
    expect(parseCard(JSON.stringify({ format: CARD_FORMAT, version: 2, kind: 'section', template: { name: 'x' } }))).toBe('newer')
    expect(parseCard('{')).toBeNull()
    expect(parseCard(JSON.stringify({ format: 'other', version: 1, kind: 'section', template: { name: 'x' } }))).toBeNull()
    expect(parseCard(JSON.stringify({ format: CARD_FORMAT, version: 1, kind: 'section', template: { name: '  ' } }))).toBeNull()
    expect(parseCard(JSON.stringify({ format: CARD_FORMAT, version: 1, kind: 'doc', template: { name: 'x' } }))).toBeNull()
    const bad = parseCard(
      JSON.stringify({
        format: CARD_FORMAT,
        version: 1,
        kind: 'character',
        image: 'javascript:alert(1)',
        template: { name: 'x', gender: 'robot', color: 'neon', prompt: [{ name: 'a', chips: [{ text: 'smile', weight: 'big', type: 'nope' }, 5] }, 'junk'], uc: 'no' },
      }),
    )
    if (!bad || bad === 'newer' || bad.kind !== 'character') throw new Error('not parsed')
    expect(bad.image).toBeUndefined()
    expect(bad.template.gender).toBe('other')
    expect(bad.template.color).toBe('slate')
    expect(bad.template.uc).toEqual([])
    expect(bad.template.prompt).toHaveLength(1)
    expect(bad.template.prompt[0].chips).toMatchObject([{ text: 'smile', type: 'tag', weight: 1, disabled: false }])
  })

  it('content key ignores image, ids and time but not tags', () => {
    const a = cardContentKey('section', section)
    expect(cardContentKey('section', { ...section, id: 'z', createdAt: 9, imageKey: undefined })).toBe(a)
    expect(cardContentKey('section', { ...section, chips: section.chips.slice(1) })).not.toBe(a)
  })
})

describe('card text', () => {
  it('prints NAI export text per section and the subtitle', () => {
    const card: ParsedCard = { kind: 'section', template: cardTemplate('section', section) }
    expect(cardBlocks(card)).toEqual([{ label: '', uc: false, muted: false, color: 'orange', text: 'sunset, 1.2::light rays::' }])
    expect(cardSubtitle(card)).toBe('场景/光照')
    const c: ParsedCard = { kind: 'character', template: cardTemplate('character', frieren()) }
    expect(cardSubtitle(c)).toBe('♀ · 葬送的芙莉莲')
  })

  it('wraps at commas and ellipsizes past the line limit', () => {
    const measure = (s: string) => s.length
    expect(wrapText(measure, 'aa, bb, cc', 5, 3)).toEqual(['aa,', 'bb,', 'cc'])
    expect(wrapText(measure, 'aa, bb, cc', 7, 3)).toEqual(['aa, bb,', 'cc'])
    expect(wrapText(measure, 'abcdefghij', 4, 3)).toEqual(['abcd', 'efgh', 'ij'])
    const cut = wrapText(measure, 'aa, bb, cc, dd', 4, 2)
    expect(cut).toHaveLength(2)
    expect(cut[1].endsWith('…')).toBe(true)
  })

  it('makes safe file names', () => {
    expect(cardFileName('a/b:c')).toBe('a_b_c.png')
    expect(cardFileName('   ')).toBe('template.png')
  })
})

describe('png chunk', () => {
  it('survives writing into a PNG and reading back', async () => {
    const png = await encodePng(new Uint8Array(4 * 4 * 4).fill(200), 4, 4)
    const json = cardJson({ kind: 'section', template: cardTemplate('section', section) })
    const out = insertTextChunks(png, [[CARD_KEY, json]])
    const meta = await readPngText(new Blob([out as BlobPart], { type: 'image/png' }))
    expect(meta[CARD_KEY]).toBe(json)
  })
})
