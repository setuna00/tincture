import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { drawCtx, resolveRuleSource, waitingForLive } from '@/components/gacha/data'
import { loadArtistList, loadArtistPopularity } from '@/lib/artist-db'
import { loadArtistSimilar, peekArtistSimilar } from '@/lib/artist-similar'
import { canonGender, loadCharWorks, worksOf } from '@/lib/char-works'
import { usesPopularity, type PoolKind } from '@/lib/gacha'
import { hasScope, newRandomSection, runRandom, slotsOf, toggleLocked, type RandomCtx, type RandomOp, type RandomResult } from '@/lib/random-block'
import { newId } from '@/lib/nai'
import { lookupTag } from '@/lib/tagdb'
import { findSection, nextCharColor, type DocStore } from '@/store/doc'
import { usePrefs } from '@/store/prefs'
import { useUi } from '@/store/ui'
import type { BoxRef, Character, RandomRule, Section } from '@/types'
import { maxCharacters } from '@/lib/nai-models'
import { docUndoToast } from '@/components/undo-toast'
import { useDoc, useDocStore } from '@/store/context'

export const RANDOM_DRAG_PREFIX = 'rnd:'
export const randomKindFromDrag = (id: string) => id.slice(RANDOM_DRAG_PREFIX.length) as PoolKind
export const RANDOM_ROWS: { kind: PoolKind; name: string; hint: string; desc: string }[] = [
  { kind: 'char', get name() { return tr('editor.randomOps.randomCharacter') }, get hint() { return tr('editor.randomOps.allCharactersDraw1') }, get desc() { return tr('editor.randomOps.draw1CharacterFromTheCharacterLibrary') } },
  { kind: 'artist', get name() { return tr('editor.randomOps.randomArtists') }, get hint() { return tr('editor.randomOps.top1000ByRepresentativePostPopularityDraw') }, get desc() { return tr('editor.randomOps.draw3ArtistsFromTheTop1000') } },
  { kind: 'tag', get name() { return tr('editor.randomOps.randomBlock') }, get hint() { return tr('editor.randomOps.selectAScopeToDraw') }, get desc() { return tr('editor.randomOps.afterInsertingSelectAScopeInThe') } },
]

export function randomCtx(rule: Pick<RandomRule, 'kind' | 'source'>): RandomCtx {
  return {
    ...drawCtx(rule),
    live: resolveRuleSource,
    workOf: (t) => worksOf(t)[0] ?? null,
    canonGender,
    isChar: (t) => lookupTag(t)?.category === 'character',
    ...(rule.kind === 'artist' ? { near: nearArtists() } : {}),
  }
}

const NONE: readonly string[] = []
/** Close styles under the similar-artists method chosen in the inspector; artists outside the table avoid nothing. */
function nearArtists(): ((tag: string) => readonly string[]) | undefined {
  const index = peekArtistSimilar()
  if (!index) return undefined
  const algo = usePrefs.getState().similarAlgo
  return (tag) => index.get(tag)?.[algo] ?? NONE
}

/** The similar table only steers artist draws; a failed load just draws without avoiding. */
let similarTried = false
function ensureSimilar(rule: Pick<RandomRule, 'kind'>): Promise<unknown> | null {
  if (rule.kind !== 'artist' || similarTried || peekArtistSimilar()) return null
  similarTried = true
  return loadArtistSimilar().catch(() => null)
}

async function ensureLive(rule: RandomRule) {
  const jobs: Promise<unknown>[] = []
  if (rule.source.some((s) => s.kind === 'artists')) jobs.push(loadArtistList())
  if (usesPopularity(rule.source)) jobs.push(loadArtistPopularity())
  if (rule.source.some((s) => s.kind === 'chars')) jobs.push(loadCharWorks())
  return Promise.all(jobs).then(() => true, () => false)
}

const sameList = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i])

export async function applyRandom(store: DocStore, id: string, op: RandomOp, patch?: Partial<RandomRule>, coalesce?: string) {
  const f = findSection(store.getState().doc, id)
  if (!f?.section.random) return
  const rule: RandomRule = { ...f.section.random, ...patch }
  const similar = ensureSimilar(rule)
  if (similar) {
    await similar
    return applyRandom(store, id, op, patch, coalesce)
  }
  const res = runRandom(rule, f.section.chips, op, randomCtx(rule))
  if (!res) {
    if (patch) store.getState().setRandom(id, { rule }, coalesce)
    const loaded = await ensureLive(rule)
    const g = findSection(store.getState().doc, id)
    if (g?.section.random?.source !== rule.source) return
    if (!loaded || waitingForLive(g.section.random)) {
      toast.error(tr('editor.randomOps.cannotLoadRandomBlockData'))
      return
    }
    return applyRandom(store, id, op)
  }
  const next = res.locked ? { ...rule, locked: res.locked } : rule
  const chips = sameList(res.chips, f.section.chips) ? undefined : res.chips
  if (!patch && !chips && !res.locked && !res.gender) return
  store.getState().setRandom(id, { rule: patch || res.locked ? next : undefined, chips, gender: res.gender }, coalesce)
}

export const rerollRandom = (store: DocStore, id: string, tags?: readonly string[]) => applyRandom(store, id, tags?.length ? { kind: 'reroll', tags } : { kind: 'roll' })

export function lockRandom(store: DocStore, id: string, tags?: readonly string[], coalesce?: string) {
  const s = findSection(store.getState().doc, id)?.section
  if (!s?.random) return
  const rule = tags?.length
    ? s.random.lockAll
      ? { ...s.random, lockAll: undefined, locked: slotsOf(s.random, s.chips, (tag) => lookupTag(tag)?.category === 'character').map((slot) => slot.tag).filter((tag) => !tags.includes(tag)) }
      : { ...s.random, locked: toggleLocked(s.random, tags) }
    : { ...s.random, lockAll: !s.random.lockAll || undefined }
  store.getState().setRandom(id, { rule }, coalesce)
}

export function lockSelected(store: DocStore, chipIds: readonly string[]) {
  const key = newId('lock')
  for (const [id, tags] of selectedRandomTags(store, chipIds)) lockRandom(store, id, tags, key)
}

export function useSelectedLock(chipIds: readonly string[]) {
  const store = useDocStore()
  const state = useDoc(() => {
    const groups = selectedRandomTags(store, chipIds)
    if (!groups.size) return null
    return [...groups].every(([id, tags]) => {
      const rule = findSection(store.getState().doc, id)!.section.random!
      return rule.lockAll || tags.every((tag) => rule.locked?.includes(tag))
    })
  })
  return { visible: state !== null, locked: state === true, toggle: () => lockSelected(store, chipIds) }
}

export function selectedRandomTags(store: DocStore, chipIds: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  const doc = store.getState().doc
  const want = new Set(chipIds)
  const visit = (list: Section[]) => {
    for (const s of list) {
      if (!s.random || !s.chips.some((c) => want.has(c.id))) continue
      const tags: string[] = []
      let cur = ''
      for (const c of s.chips) {
        if (s.random.kind !== 'char' || lookupTag(c.text)?.category === 'character' || !cur) cur = c.text
        if (want.has(c.id) && !tags.includes(cur)) tags.push(cur)
      }
      out.set(s.id, tags)
    }
  }
  visit(doc.base.prompt)
  visit(doc.base.uc)
  for (const c of doc.characters) {
    visit(c.prompt)
    visit(c.uc)
  }
  return out
}

export type RandomDrop = { near: string; side: 'before' | 'after' } | { box: BoxRef }

/** `rule` replaces the kind's default rule (agent inserts); `toast` as a string replaces the default message. */
export async function insertRandom(store: DocStore, kind: PoolKind, at: RandomDrop | null, opts: { toast?: boolean | string; rule?: RandomRule } = {}): Promise<string | null> {
  const message = (fallback: string) => (typeof opts.toast === 'string' ? opts.toast : fallback)
  if (kind === 'char') {
    const max = maxCharacters(store.getState().doc.settings.model)
    if (store.getState().doc.characters.length >= max) {
      toast.error(tr('editor.randomOps.characterLimitReached', { v0: max }))
      return null
    }
    const color = nextCharColor(store.getState().doc.characters.map((c) => c.color))
    const sec = newRandomSection('char', color)
    if (opts.rule) sec.random = opts.rule
    await ensureLive(sec.random!)
    const res = runRandom(sec.random!, [], { kind: 'roll' }, randomCtx(sec.random!))
    if (res) sec.chips = res.chips
    const ch: Character = { id: newId('ch'), name: '', gender: res?.gender?.gender ?? 'other', color, prompt: [sec], uc: [], enabled: true, center: { x: 0.5, y: 0.5 } }
    if (res?.gender?.genderExtra) ch.genderExtra = structuredClone(res.gender.genderExtra)
    if (!store.getState().insertCharacter(ch)) return null
    useUi.getState().flash(ch.id)
    if (opts.toast) docUndoToast(store, message(tr('editor.randomOps.addedARandomCharacter')))
    return ch.id
  }
  const sec = newRandomSection(kind)
  if (opts.rule) sec.random = opts.rule
  if (hasScope(sec.random!)) {
    await Promise.all([ensureLive(sec.random!), ensureSimilar(sec.random!)])
    const res = runRandom(sec.random!, [], { kind: 'roll' }, randomCtx(sec.random!))
    if (res) sec.chips = res.chips
  }
  const target = at ?? { box: { kind: 'base', field: 'prompt' } as BoxRef }
  store.getState().insertSection(sec, target)
  useUi.getState().flash(sec.id)
  // No scope yet: select it so the panel with the scope picker is on screen.
  if (!hasScope(sec.random!)) useUi.getState().select(null, sec.id)
  if (opts.toast) docUndoToast(store, message(tr('editor.randomOps.insertedRandomBlock', { v0: sec.name })))
  return sec.id
}

/**
 * Change a random section's rule in one undo step, redrawing as the panel does:
 * a new scope swaps out what fell outside it, a new count adds or drops draws, new weights rewrite the weights, new genders re-pick the gender.
 * Returns false when the draw data could not be loaded.
 */
export async function editRandomRule(store: DocStore, id: string, rule: RandomRule, ops: readonly RandomOp[]): Promise<boolean> {
  await Promise.all([ensureLive(rule), ensureSimilar(rule)])
  const f = findSection(store.getState().doc, id)
  if (!f?.section.random) return false
  let next = rule
  let chips = f.section.chips
  let gender: RandomResult['gender']
  for (const op of ops) {
    const res = runRandom(next, chips, op, randomCtx(next))
    if (!res) return false
    chips = res.chips
    if (res.locked) next = { ...next, locked: res.locked }
    if (res.gender) gender = res.gender
  }
  store.getState().setRandom(id, { rule: next, chips: sameList(chips, f.section.chips) ? undefined : chips, gender })
  return true
}
