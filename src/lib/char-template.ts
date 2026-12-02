import { currentLang, t as tr } from '@/i18n'
import type { CharacterTemplate } from '@/store/library'
import type { Character, Chip, Section, SectionColor } from '@/types'
import { defOfValue, sameGender, sameGenderExtra, takeGender, type GenderValue } from './gender'
import { newId, parsePrompt, toChip } from './nai'
import { sameChipContent } from './template-link'

type Content = Pick<Character, 'gender' | 'genderExtra' | 'prompt' | 'uc' | 'baseSections'>
type Sec = Pick<Section, 'chips' | 'muted'>

export function sameSections(a: readonly Section[], b: readonly Section[]): boolean {
  return a.length === b.length && a.every((s, i) => s.id === b[i].id && !!s.muted === !!b[i].muted && sameChipContent(s.chips, b[i].chips))
}

/** Sections that came from the linked template; without a record every section counts, as before base sections existed. */
export const baseIds = (c: Pick<Character, 'prompt' | 'uc' | 'baseSections'>): Set<string> => new Set(c.baseSections ?? [...c.prompt, ...c.uc].map((s) => s.id))

/** Image-specific sections (added after the template) may change freely; only the template's own sections and gender count as edits. */
export function sameCharacterContent(a: Content, b: Content): boolean {
  if (a.gender !== b.gender || !sameGenderExtra(a.genderExtra, b.genderExtra)) return false
  const ia = baseIds(a)
  const ib = baseIds(b)
  return sameSections(a.prompt.filter((s) => ia.has(s.id)), b.prompt.filter((s) => ib.has(s.id))) && sameSections(a.uc.filter((s) => ia.has(s.id)), b.uc.filter((s) => ib.has(s.id)))
}

export const hasExtraSections = (c: Pick<Character, 'prompt' | 'uc' | 'baseSections'>) => {
  const ids = baseIds(c)
  return [...c.prompt, ...c.uc].some((s) => !ids.has(s.id))
}

const sameSec = (a: Sec, b: Sec) => !!a.muted === !!b.muted && sameChipContent(a.chips, b.chips)
const sameSecList = (a: readonly Sec[], b: readonly Sec[]) => a.length === b.length && a.every((s, i) => sameSec(s, b[i]))

/** The picked sections hold exactly the template's content (gender, sections in order, tags, toggles). */
export function sameAsTemplate(c: Pick<Character, 'gender' | 'genderExtra' | 'prompt' | 'uc'>, picked: ReadonlySet<string>, t: Pick<CharacterTemplate, 'gender' | 'genderExtra' | 'prompt' | 'uc'>): boolean {
  return (
    c.gender === t.gender &&
    sameGenderExtra(c.genderExtra, t.genderExtra) &&
    sameSecList(c.prompt.filter((s) => picked.has(s.id)), t.prompt) &&
    sameSecList(c.uc.filter((s) => picked.has(s.id)), t.uc)
  )
}

/** Find the template's sections inside the character, in order and unchanged; null when any is missing or the gender differs. */
export function matchTemplate(c: Pick<Character, 'gender' | 'genderExtra' | 'prompt' | 'uc'>, t: Pick<CharacterTemplate, 'gender' | 'genderExtra' | 'prompt' | 'uc'>): string[] | null {
  if (c.gender !== t.gender || !sameGenderExtra(c.genderExtra, t.genderExtra)) return null
  const ids: string[] = []
  for (const box of ['prompt', 'uc'] as const) {
    let i = 0
    for (const ts of t[box]) {
      while (i < c[box].length && !sameSec(c[box][i], ts)) i++
      if (i >= c[box].length) return null
      ids.push(c[box][i++].id)
    }
  }
  return ids
}

/** Record base sections for linked characters from before they existed, and clear "edited" when the template's sections are all still intact. */
export function rebaseCharacters<T extends Pick<Character, 'templateId' | 'templateEdited' | 'baseSections' | 'gender' | 'genderExtra' | 'prompt' | 'uc'>>(chars: readonly T[], templates: readonly CharacterTemplate[]): T[] {
  let changed = false
  const out = chars.map((c) => {
    if (!c.templateId) return c
    const t = templates.find((x) => x.id === c.templateId)
    if (!t) return c
    if (!c.templateEdited) {
      if (c.baseSections) return c
      changed = true
      return { ...c, baseSections: [...c.prompt, ...c.uc].map((s) => s.id) }
    }
    const ids = matchTemplate(c, t)
    if (!ids) return c
    changed = true
    const { templateEdited: _, ...rest } = c
    return { ...rest, baseSections: ids } as T
  })
  return changed ? out : (chars as T[])
}

function freshSections(list: readonly Section[]): Section[] {
  return list.map(({ textMode: _, ...s }) => ({ ...structuredClone(s), id: newId('s'), chips: s.chips.map((c) => ({ ...c, id: newId('c') })) }))
}

export function characterFromTemplate(t: CharacterTemplate): Character {
  const prompt = freshSections(t.prompt)
  const uc = freshSections(t.uc)
  const c: Character = {
    id: newId('ch'),
    name: t.name,
    gender: t.gender,
    ...(t.genderExtra ? { genderExtra: structuredClone(t.genderExtra) } : {}),
    color: t.color,
    prompt,
    uc,
    enabled: true,
    center: { x: 0.5, y: 0.5 },
    templateId: t.id,
    baseSections: [...prompt, ...uc].map((s) => s.id),
  }
  if (t.note) c.note = t.note
  if (t.work) c.work = t.work
  return c
}

/** `picked` limits the template to those sections (the save box's checkboxes); omitted = every section. */
export function templateFromCharacter(c: Character, name: string, picked?: ReadonlySet<string>): Omit<CharacterTemplate, 'id' | 'createdAt'> {
  const strip = (list: readonly Section[]) => list.filter((s) => !picked || picked.has(s.id)).map(({ textMode: _, random: __, ...s }) => structuredClone(s))
  const t: Omit<CharacterTemplate, 'id' | 'createdAt'> = { name, gender: c.gender, color: c.color, prompt: strip(c.prompt), uc: strip(c.uc) }
  if (c.genderExtra) t.genderExtra = structuredClone(c.genderExtra)
  if (c.note) t.note = c.note
  if (c.work?.trim()) t.work = c.work.trim()
  return t
}

export interface NewCharacterInput {
  name: string
  gender: GenderValue
  positive: string
  negative: string
  color: SectionColor
  note?: string
  work?: string
  imageKey?: string
}

export function templateFromPrompt(input: NewCharacterInput): Omit<CharacterTemplate, 'id' | 'createdAt'> {
  const { color } = input
  const section = (name: string, chips: Chip[]): Section => ({ id: newId('s'), name, color, muted: false, chips })
  const pos = [section(tr('editor.charTemplate.appearance'), parsePrompt(input.positive).map(toChip))]
  const negChips = parsePrompt(input.negative).map(toChip)
  const def = defOfValue(input.gender)
  const taken = takeGender(pos, def ? [def] : [])
  const t: Omit<CharacterTemplate, 'id' | 'createdAt'> = {
    name: input.name.trim(),
    gender: input.gender.gender,
    color,
    prompt: sameGender(taken, input.gender) ? taken.sections : pos,
    uc: negChips.length ? [section(tr('storage.negative'), negChips)] : [],
  }
  if (input.gender.genderExtra) t.genderExtra = structuredClone(input.gender.genderExtra)
  if (input.note?.trim()) t.note = input.note.trim()
  if (input.work?.trim()) t.work = input.work.trim()
  if (input.imageKey) t.imageKey = input.imageKey
  return t
}

function* activeTagTexts(c: Pick<Character, 'prompt'>) {
  for (const s of c.prompt) {
    if (s.muted) continue
    for (const chip of s.chips) {
      if (!chip.disabled && chip.weight > 0 && (chip.type === 'tag' || chip.type === 'interaction')) yield chip.text
    }
  }
}

export function characterTags(c: Pick<Character, 'prompt'>, isCharTag: (name: string) => boolean): string[] {
  const tags = new Set<string>()
  for (const text of activeTagTexts(c)) if (isCharTag(text)) tags.add(text)
  return [...tags]
}

export interface WorkContext {
  isCharTag(name: string): boolean
  worksOf(tag: string): string[]
  workLabel(work: string): string
  npmi(a: string, b: string): number
  charLabel(tag: string): string
  canonical(name: string): string
}

export interface CharacterDisplay {
  name?: string
  nameFromTag: boolean
  work?: string
  workFromTag: boolean
}

export function characterDisplay(c: Pick<Character, 'name' | 'work' | 'prompt'>, ctx: WorkContext): CharacterDisplay {
  const tags = Array.from(activeTagTexts(c), (text) => ctx.canonical(text))
  const tag = tags.find((t) => ctx.isCharTag(t))
  const name = c.name.trim()
  const work = c.work?.trim()
  let read: string | undefined
  if (!work && tag) {
    const ws = ctx.worksOf(tag)
    const w = ws.find((x) => tags.includes(x)) ?? ws[0]
    if (w) read = currentLang() === 'en' ? w : ctx.workLabel(w)
  }
  const random = c.prompt.some((s) => s.random?.kind === 'char')
  const label = tag ? currentLang() === 'en' ? tag : ctx.charLabel(tag) : undefined
  return {
    name: name || (random ? (label ? tr('editor.charTemplate.randomCharacter', { v0: label }) : tr('editor.charTemplate.randomCharacter2')) : label),
    nameFromTag: !name && (!!tag || random),
    work: work || read,
    workFromTag: !work && !!read,
  }
}

export function workSuggestions(c: Pick<Character, 'prompt'>, ctx: WorkContext): { label: string; work: string; from: string }[] {
  const out: { label: string; work: string; from: string }[] = []
  for (const tag of characterTags(c, ctx.isCharTag))
    for (const work of ctx.worksOf(tag)) if (!out.some((x) => x.work === work)) out.push({ label: currentLang() === 'en' ? work : ctx.workLabel(work), work, from: tag })
  return out
}

function workKeys(c: Pick<Character, 'prompt' | 'work'>, ctx: WorkContext): Set<string> {
  const keys = new Set<string>()
  if (c.work?.trim()) keys.add(c.work.trim().toLowerCase())
  for (const tag of characterTags(c, ctx.isCharTag))
    for (const w of ctx.worksOf(tag)) {
      keys.add(w.toLowerCase())
      keys.add(ctx.workLabel(w).toLowerCase())
    }
  return keys
}

export interface RelatedCharacter {
  template: CharacterTemplate
  why: 'work' | 'cooc'
  work?: string
}

export function relatedCharacters(c: Character, templates: readonly CharacterTemplate[], docChars: readonly Character[], ctx: WorkContext): RelatedCharacter[] {
  const seeds = characterTags(c, ctx.isCharTag)
  const mine = workKeys(c, ctx)
  if (!seeds.length && !mine.size) return []
  const linked = new Set(docChars.flatMap((x) => (x.templateId ? [x.templateId] : [])))
  const present = new Set(docChars.flatMap((x) => characterTags(x, ctx.isCharTag)))
  const work: RelatedCharacter[] = []
  const cooc: (RelatedCharacter & { score: number })[] = []
  for (const t of templates) {
    if (t.id === c.templateId || linked.has(t.id)) continue
    const tags = characterTags(t, ctx.isCharTag)
    if (tags.some((x) => present.has(x))) continue
    const keys = workKeys(t, ctx)
    if ([...keys].some((k) => mine.has(k))) {
      const fromTag = tags.flatMap((x) => ctx.worksOf(x)).find((w) => mine.has(w.toLowerCase()) || mine.has(ctx.workLabel(w).toLowerCase()))
      work.push({ template: t, why: 'work', work: t.work?.trim() || (fromTag ? ctx.workLabel(fromTag) : undefined) })
      continue
    }
    let score = 0
    for (const a of seeds) for (const b of tags) score = Math.max(score, ctx.npmi(a, b))
    if (score > 0) cooc.push({ template: t, why: 'cooc', score })
  }
  return [...work, ...cooc.sort((a, b) => b.score - a.score).map(({ score: _, ...r }) => r)]
}

export function knownWorks(templates: readonly Pick<CharacterTemplate, 'work'>[], docChars: readonly Pick<Character, 'work'>[]): string[] {
  const all = new Set<string>()
  for (const x of [...templates, ...docChars]) if (x.work?.trim()) all.add(x.work.trim())
  return [...all].sort((a, b) => a.localeCompare(b, 'zh'))
}
