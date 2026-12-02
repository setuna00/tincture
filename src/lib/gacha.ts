import { t as tr } from '@/i18n'
import { SECTION_COLORS, type Gender, type GenderExtra, type SectionColor } from '@/types'
import { cleanGenderDef, valueOfDef, type GenderDef, type GenderValue } from './gender'
import { exportString, newId, toChip, type ParsedChip } from './nai'
import { ARTIST_ALGO_LABEL, isPopAlgo, type ArtistAlgo, type PopAlgo } from './artist-rank'

export const POP_MIN = -1
export const POP_MAX = 1
export const POP_STEP = 0.25
export const clampPop = (v: number) => Math.round(Math.min(POP_MAX, Math.max(POP_MIN, v)) * 100) / 100
export const popOfPick = (pick: unknown): number => (pick === 'popular' ? 1 : 0)
/** v3 stores pick (flat/popular); v4 stores popularity (0/1). Preserve an existing popularity value. */
export function withPopularity(p: GachaPool & { pick?: unknown }): GachaPool {
  const { pick, ...rest } = p
  return { ...rest, popularity: typeof p.popularity === 'number' ? p.popularity : popOfPick(pick), ...(p.children ? { children: p.children.map(withPopularity) } : {}) }
}
export type ArtistWeight = 'none' | 'main' | 'rand'
export type PoolKind = 'tag' | 'artist' | 'char'
export type PoolTarget = 'prompt' | 'uc'
export type Count = [number, number]
export type GenderPick = 'canon' | Gender | GenderDef

export const genderPickKey = (g: GenderPick) => (typeof g === 'string' ? g : `x:${g.gender}:${g.name}:${g.tags.join(',')}`)

/** Missing by means post counts; popularity sources use top (0 = all, omitted = default), not minCount. */
export type PoolSource =
  | { kind: 'list'; list: 'a' | 'b' | 'c'; path: string; minCount?: number }
  | { kind: 'mylist'; list: string; node: string }
  | { kind: 'artists'; minCount?: number; by?: PopAlgo; top?: number }
  | { kind: 'artistColl'; coll: string }
  | { kind: 'work'; work: string; minCount?: number }
  | { kind: 'chars'; minCount?: number }

export const ARTIST_MIN_OPTIONS = [0, 100, 500, 1000] as const
export const ARTIST_TOP_OPTIONS = [0, 2000, 1000, 500] as const
export const DEFAULT_ARTIST_TOP = 1000
export const DEFAULT_ARTIST_SOURCE: PoolSource = { kind: 'artists', by: 'rep', top: DEFAULT_ARTIST_TOP }
type ArtistsSource = Extract<PoolSource, { kind: 'artists' }>
export const artistAlgoOf = (s: ArtistsSource): ArtistAlgo => s.by ?? 'count'
export const artistTopOf = (s: ArtistsSource) => s.top ?? DEFAULT_ARTIST_TOP
export const poolArtistAlgo = (source: readonly PoolSource[] = []): ArtistAlgo => {
  const s = source.find((x): x is ArtistsSource => x.kind === 'artists')
  return s ? artistAlgoOf(s) : 'count'
}
export const usesPopularity = (source: readonly PoolSource[] = []) => source.some((s) => s.kind === 'artists' && artistAlgoOf(s) !== 'count')
const snapMin = (n: number) => ARTIST_MIN_OPTIONS.filter((o) => o <= n).pop() ?? 0
const snapTop = (n: number) => (n <= 0 ? 0 : [...ARTIST_TOP_OPTIONS].filter((o) => o > 0).sort((a, b) => Math.abs(a - n) - Math.abs(b - n) || b - a)[0])
export function cleanArtistsSource(s: Record<string, unknown>): ArtistsSource {
  if (isPopAlgo(s.by)) return { kind: 'artists', by: s.by, ...(typeof s.top === 'number' ? { top: snapTop(s.top) } : {}) }
  return { kind: 'artists', ...(typeof s.minCount === 'number' ? { minCount: snapMin(s.minCount) } : {}) }
}
export function artistsSourceName(s: ArtistsSource): string {
  const algo = artistAlgoOf(s)
  if (algo === 'count') {
    const min = s.minCount ?? DEFAULT_MIN_COUNT
    return min ? tr('gacha.gacha.artistLibraryPosts', { v0: min }) : tr('gacha.gacha.allArtists')
  }
  const top = artistTopOf(s)
  return top ? tr('gacha.gacha.artistLibraryTopBy', { v0: ARTIST_ALGO_LABEL[algo], v1: top }) : tr('gacha.gacha.allArtists')
}

export const CHAR_MIN_OPTIONS = [0, 500, 1000, 5000] as const

export function charsAtLeast(names: readonly string[], entry: (t: string) => { count: number; old?: 1 | 2 } | undefined, min: number): string[] {
  const out: [string, number][] = []
  for (const t of names) {
    const e = entry(t)
    if (e && e.count >= min && e.old !== 2) out.push([t, e.count])
  }
  return out.sort((a, b) => b[1] - a[1]).map(([t]) => t)
}

export const isLiveSource = (s: PoolSource) => s.kind === 'artists' || s.kind === 'artistColl' || s.kind === 'chars'

export interface GachaPool {
  id: string
  name: string
  color: SectionColor
  kind: PoolKind
  target: PoolTarget
  tags: string[]
  source: PoolSource[]
  /** sourceTags aligns with sources; missing snapshots are hydrated, but live artist sources persist empty lists. */
  sourceTags?: string[][]
  picked?: string[]
  syncedAt?: number
  count: Count
  popularity: number
  weight?: ArtistWeight
  /** Missing weightMain / weightRest / weightRange follow the artist weight settings (DrawCtx.weights). */
  weightMain?: number
  weightRest?: number
  weightRange?: [number, number]
  genders?: GenderPick[]
  children?: GachaPool[]
}

export interface GachaCollection {
  id: string
  name: string
  pools: GachaPool[]
  createdAt: number
}

export interface Draw {
  tag: string
  locked?: boolean
  w?: number
  gender?: Gender
  genderExtra?: GenderExtra
}

export const DEFAULT_MIN_COUNT = 1000

export type Rng = () => number
export interface DrawCtx {
  countOf(tag: string): number
  allowed(tag: string): boolean
  rng: Rng
  /** Artists whose style is close to `tag`; drawing skips them so one roll's picks differ (editor random blocks only). */
  near?(tag: string): readonly string[]
  /** Artist weight settings; pools without their own values use these. */
  weights?: ArtistWeights
}

export function rollCount([min, max]: Count, available: number, rng: Rng): number {
  const hi = Math.min(Math.max(min, max), available)
  const lo = Math.min(min, hi)
  return lo + Math.floor(rng() * (hi - lo + 1))
}

/** Rank-based: weight = rank^(−popularity); ties share the best rank, unscored (≤0) entries rank last. */
export function weightsOf(cands: readonly string[], popularity: number, ctx: Pick<DrawCtx, 'countOf'>): number[] {
  if (!popularity) return cands.map(() => 1)
  const counts = cands.map((t) => ctx.countOf(t))
  const scored = counts.filter((c) => c > 0).sort((a, b) => b - a)
  const rankOf = new Map<number, number>()
  scored.forEach((c, i) => {
    if (!rankOf.has(c)) rankOf.set(c, i + 1)
  })
  const last = scored.length + 1
  return counts.map((c) => Math.pow(c > 0 ? rankOf.get(c)! : last, -popularity))
}

/** Weighted draw without replacement. With ctx.near, candidates close to `avoid` or to an earlier pick are skipped while others remain. */
export function sample(cands: readonly string[], k: number, popularity: number, ctx: Omit<DrawCtx, 'allowed'>, avoid: readonly string[] = []): string[] {
  const left = [...cands]
  const w = weightsOf(left, popularity, ctx)
  const out: string[] = []
  const near = ctx.near
  const close = new Set<string>()
  const block = (tag: string) => {
    if (!near) return
    for (const t of near(tag)) close.add(t)
    for (const t of left) if (near(t).includes(tag)) close.add(t)
  }
  avoid.forEach(block)
  while (out.length < k && left.length) {
    const open = close.size ? left.map((t) => !close.has(t)) : null
    const usable = open?.some(Boolean) ? open : null
    const sum = w.reduce((a, b, j) => a + (usable && !usable[j] ? 0 : b), 0)
    let r = ctx.rng() * sum
    let i = 0
    let last = -1
    for (; i < left.length; i++) {
      if (usable && !usable[i]) continue
      last = i
      r -= w[i]
      if (r < 0) break
    }
    if (i === left.length) i = last
    const [tag] = left.splice(i, 1)
    w.splice(i, 1)
    out.push(tag)
    block(tag)
  }
  return out
}

export function candidates(pool: Pick<GachaPool, 'tags'>, ctx: Pick<DrawCtx, 'allowed'>, exclude: readonly string[], taken: readonly string[] = []): string[] {
  const no = new Set([...exclude, ...taken])
  return pool.tags.filter((t) => !no.has(t) && ctx.allowed(t))
}

export interface DrawOpts {
  count: Count
  popularity: number
  exclude: readonly string[]
  ctx: DrawCtx
}

export function drawPool(pool: GachaPool, prev: readonly Draw[], { count, popularity, exclude, ctx }: DrawOpts): Draw[] {
  const kept = prev.filter((d) => d.locked)
  const cands = candidates(pool, ctx, exclude, kept.map((d) => d.tag))
  const n = Math.max(kept.length, rollCount(count, kept.length + cands.length, ctx.rng))
  const order = new Map(pool.tags.map((t, i) => [t, i]))
  const replaced = prev.filter((d) => !d.locked).map((d) => d.tag)
  const fresh = sample(cands, n - kept.length, popularity, ctx, replaced)
    .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
    .map((tag): Draw => ({ tag }))
  const out: Draw[] = []
  for (const d of prev) {
    if (d.locked) out.push(d)
    else if (fresh.length && out.length < n) out.push(fresh.shift()!)
  }
  out.push(...fresh)
  return applyWeights(pool, out, ctx)
}

export function rerollDraws(pool: GachaPool, prev: readonly Draw[], tags: readonly string[], { popularity, exclude, ctx }: Omit<DrawOpts, 'count'>): Draw[] {
  const out = prev.map((d) => ({ ...d }))
  // Avoid styles close to every artist being replaced and to each fresh pick of this reroll.
  const avoid = out.filter((d) => tags.includes(d.tag) && !d.locked).map((d) => d.tag)
  for (const d of out) {
    if (!tags.includes(d.tag) || d.locked) continue
    const [tag] = sample(candidates(pool, ctx, exclude, out.map((x) => x.tag)), 1, popularity, ctx, avoid)
    if (tag) {
      d.tag = tag
      avoid.push(tag)
      delete d.w
    }
  }
  return applyWeights(pool, out, ctx)
}

export function fitDraws(pool: GachaPool, prev: readonly Draw[], { count, popularity, exclude, ctx }: DrawOpts): Draw[] {
  const [min, max] = count
  if (prev.length > max) {
    const out = [...prev]
    for (let i = out.length - 1; i >= 0 && out.length > max; i--) if (!out[i].locked) out.splice(i, 1)
    return applyWeights(pool, out, ctx)
  }
  if (prev.length >= min) return [...prev]
  const extra = sample(candidates(pool, ctx, exclude, prev.map((d) => d.tag)), min - prev.length, popularity, ctx).map((tag): Draw => ({ tag }))
  return applyWeights(pool, [...prev, ...extra], ctx)
}

export const W_MIN = 0.1
export const W_MAX = 2
export const W_STEP = 0.05
/** Main / rest = first artist / the others in main mode; range = rand mode's [low, high]. */
export interface ArtistWeights {
  main: number
  rest: number
  range: [number, number]
}
/** V5 artists are far stronger than V4.5 ones; community guidance maps V4.5's 1 → 0.35 and 1.5 → 0.5, so 1.3 / 1 and 0.7–1.3 scale to these. */
export const DEFAULT_ARTIST_WEIGHTS: Readonly<ArtistWeights> = { main: 0.45, rest: 0.35, range: [0.25, 0.45] }
const roundW = (w: number) => Math.round(w * 20) / 20
export const clampW = (v: number) => roundW(Math.min(W_MAX, Math.max(W_MIN, v)))
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
/** Settings values are clamped and the range sorted; anything unreadable falls back to the default. */
export function cleanArtistWeights(raw: unknown): ArtistWeights {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_ARTIST_WEIGHTS
  const range = Array.isArray(r.range) && r.range.length === 2 && r.range.every(isNum) ? (r.range as number[]).map(clampW) : d.range
  return { main: isNum(r.main) ? clampW(r.main) : d.main, rest: isNum(r.rest) ? clampW(r.rest) : d.rest, range: [Math.min(...range), Math.max(...range)] }
}
type WeightFields = Pick<GachaPool, 'weightMain' | 'weightRest' | 'weightRange'>
export const weightMainOf = (p: WeightFields, d: Readonly<ArtistWeights> = DEFAULT_ARTIST_WEIGHTS) => p.weightMain ?? d.main
export const weightRestOf = (p: WeightFields, d: Readonly<ArtistWeights> = DEFAULT_ARTIST_WEIGHTS) => p.weightRest ?? d.rest
export const weightRangeOf = (p: WeightFields, d: Readonly<ArtistWeights> = DEFAULT_ARTIST_WEIGHTS): readonly [number, number] => p.weightRange ?? d.range
export function applyWeights(pool: Pick<GachaPool, 'kind' | 'weight'> & WeightFields, draws: Draw[], ctx: Pick<DrawCtx, 'rng' | 'weights'>): Draw[] {
  if (pool.kind !== 'artist') return draws.map(({ w: _, ...d }) => d)
  const mode = pool.weight ?? 'none'
  const main = weightMainOf(pool, ctx.weights)
  const others = weightRestOf(pool, ctx.weights)
  const [lo, hi] = weightRangeOf(pool, ctx.weights)
  return draws.map((d, i) => {
    if (mode === 'main') return { ...d, w: i === 0 ? main : others }
    if (mode === 'rand') return { ...d, w: d.w ?? roundW(lo + ctx.rng() * (hi - lo)) }
    const { w: _, ...rest } = d
    return rest
  })
}

export function drawText(pool: Pick<GachaPool, 'kind'>, d: Draw): string {
  if (pool.kind !== 'artist') return d.tag
  const w = d.w ?? 1
  return Math.abs(w - 1) < 1e-9 ? `artist:${d.tag}` : `${w}::artist:${d.tag}::`
}

/** Pool entries are literal tags; parsing prompt syntax would split bracketed names or misclassify them as sentences. */
export function drawChip(pool: Pick<GachaPool, 'kind'>, d: Pick<Draw, 'tag' | 'w'>): ParsedChip {
  return pool.kind === 'artist' ? { text: d.tag, type: 'artist', weight: d.w ?? 1 } : { text: d.tag, type: 'tag', weight: 1 }
}
export const tagChip = (text: string): ParsedChip => ({ text, type: 'tag', weight: 1 })

export function odds(pool: GachaPool, popularity: number, exclude: readonly string[], ctx: Omit<DrawCtx, 'rng'>): { tag: string; p: number }[] {
  const cands = candidates(pool, ctx, exclude)
  const w = weightsOf(cands, popularity, ctx)
  const sum = w.reduce((a, b) => a + b, 0) || 1
  return cands.map((tag, i) => ({ tag, p: w[i] / sum })).sort((a, b) => b.p - a.p)
}

export function pushCount([lo, hi]: Count, which: 0 | 1, v: number): Count {
  return which === 0 ? [v, Math.max(hi, v)] : [Math.min(lo, v), v]
}

export const isFixed = (pool: Pick<GachaPool, 'count' | 'tags'>) => pool.tags.length > 0 && pool.count[0] >= pool.tags.length

export function countLabel(pool: Pick<GachaPool, 'tags'>, count: Count): string {
  if (pool.tags.length > 0 && count[0] >= pool.tags.length) return tr('gacha.gacha.all')
  return count[0] === count[1] ? String(count[0]) : `${count[0]}–${count[1]}`
}

export function diffTags(old: readonly string[], fresh: readonly string[]): { added: string[]; removed: string[] } {
  const a = new Set(old)
  const b = new Set(fresh)
  return { added: fresh.filter((t) => !a.has(t)), removed: old.filter((t) => !b.has(t)) }
}

export function contentOf(p: Pick<GachaPool, 'sourceTags' | 'picked'>): string[] {
  return [...new Set([...(p.sourceTags ?? []).flat(), ...(p.picked ?? [])])]
}

export function withContent<P extends GachaPool>(p: P, patch: Partial<Pick<GachaPool, 'source' | 'sourceTags' | 'picked'>> = {}): P {
  const next = { ...p, ...patch }
  return { ...next, tags: contentOf(next) }
}

export function addSources<P extends GachaPool>(p: P, add: { source: PoolSource; tags: string[] }[], same: (a: PoolSource, b: PoolSource) => boolean): P {
  const source = [...p.source]
  const sourceTags = [...(p.sourceTags ?? p.source.map(() => []))]
  for (const a of add) {
    if (source.some((s) => same(s, a.source))) continue
    source.push(a.source)
    sourceTags.push(a.tags)
  }
  return withContent(p, { source, sourceTags, syncedAt: Date.now() } as Partial<GachaPool>)
}

export function removeSource<P extends GachaPool>(p: P, i: number): P {
  return withContent(p, { source: p.source.filter((_, k) => k !== i), sourceTags: (p.sourceTags ?? []).filter((_, k) => k !== i) })
}

export function addPicked<P extends GachaPool>(p: P, tags: readonly string[]): { pool: P; added: string[]; inSource: string[]; dup: string[] } {
  const fromSources = new Set((p.sourceTags ?? []).flat())
  const picked = [...(p.picked ?? [])]
  const added: string[] = []
  const inSource: string[] = []
  const dup: string[] = []
  for (const t of tags) {
    if (fromSources.has(t)) inSource.push(t)
    else if (picked.includes(t)) dup.push(t)
    else {
      picked.push(t)
      added.push(t)
    }
  }
  return { pool: withContent(p, { picked }), added, inSource, dup }
}

export const removePicked = <P extends GachaPool>(p: P, tag: string): P => withContent(p, { picked: (p.picked ?? []).filter((t) => t !== tag) })

/** Nested result keys encode character-pool id, character tag, and child-pool id separated by '›'. */
export const CHILD_SEP = '›'
export const childKey = (charPoolId: string, charTag: string, childId: string) => `${charPoolId}${CHILD_SEP}${charTag}${CHILD_SEP}${childId}`
export function parseChildKey(key: string): { charPoolId: string; charTag: string; childId: string } | null {
  const parts = key.split(CHILD_SEP)
  return parts.length === 3 ? { charPoolId: parts[0], charTag: parts[1], childId: parts[2] } : null
}

export function pickGender(genders: readonly GenderPick[] | undefined, canon: Gender | null, rng: Rng): GenderValue {
  const list = genders?.length ? genders : (['canon'] as const)
  const g = list[Math.floor(rng() * list.length)] ?? 'canon'
  return g === 'canon' ? { gender: canon ?? 'other' } : typeof g === 'string' ? { gender: g } : valueOfDef(g)
}

export function countTags(genders: readonly Gender[]): string[] {
  const out: string[] = []
  const n = (g: Gender) => genders.filter((x) => x === g).length
  for (const [g, one, many] of [
    ['female', 'girl', 'girls'],
    ['male', 'boy', 'boys'],
    ['other', 'other', 'others'],
  ] as const) {
    const k = n(g)
    if (k) out.push(k === 1 ? `1${one}` : k >= 6 ? `6+${many}` : `${k}${many}`)
  }
  return out
}

export function resultLineOf(pools: readonly GachaPool[], results: Record<string, readonly Draw[]>, workOf: (p: GachaPool, tag: string) => string | null): string {
  const chipsIn: ParsedChip[] = []
  const chars = pools.filter((p) => p.kind === 'char')
  if (chars.length) chipsIn.push(...countTags(chars.flatMap((p) => (results[p.id] ?? []).map((d) => d.gender ?? 'other'))).map(tagChip))
  for (const p of pools)
    for (const d of results[p.id] ?? []) {
      if (p.kind !== 'char') chipsIn.push(drawChip(p, d))
      else {
        const w = workOf(p, d.tag)
        chipsIn.push(tagChip(d.tag), ...(w ? [tagChip(w)] : []))
      }
    }
  const seen = new Set<string>()
  const chips = chipsIn.map(toChip).filter((x) => {
    const k = `${x.type}:${x.text}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return exportString([{ id: '', name: '', color: 'slate', muted: false, chips }])
}

export function newPool(kind: PoolKind, target: PoolTarget, patch: Partial<GachaPool> = {}): GachaPool {
  const base: GachaPool = {
    id: newId('gp'),
    name: kind === 'artist' ? tr('gacha.gacha.artist') : kind === 'char' ? tr('gacha.gacha.character') : tr('gacha.gacha.newPool'),
    color: kind === 'artist' ? 'rose' : kind === 'char' ? 'fuchsia' : target === 'uc' ? 'slate' : 'sky',
    kind,
    target: kind === 'tag' ? target : 'prompt',
    tags: [],
    source: kind === 'artist' ? [DEFAULT_ARTIST_SOURCE] : [],
    sourceTags: kind === 'artist' ? [[]] : [],
    picked: [],
    count: [1, 1],
    popularity: 0,
    ...(kind === 'artist' ? { weight: 'main' as const } : {}),
    ...(kind === 'char' ? { genders: ['canon' as const], children: [] } : {}),
  }
  return withContent({ ...base, ...patch })
}

const freshPool = (p: GachaPool): GachaPool => ({ ...structuredClone(p), id: newId('gp'), ...(p.children ? { children: p.children.map(freshPool) } : {}) })

export function stripLive(p: GachaPool): GachaPool {
  const kids = p.children?.map(stripLive)
  if (!p.source.some(isLiveSource)) return kids && kids.some((k, i) => k !== p.children![i]) ? { ...p, children: kids } : p
  return withContent({ ...p, ...(kids ? { children: kids } : {}) }, { sourceTags: p.source.map((s, i) => (isLiveSource(s) ? [] : (p.sourceTags?.[i] ?? []))) })
}

export function cloneCollection(c: GachaCollection, name = c.name): GachaCollection {
  return { id: newId('gc'), name, createdAt: Date.now(), pools: c.pools.map(freshPool) }
}

export const GACHA_SCHEMA_ID = 'pe-gacha/1'

export interface GachaFilePool {
  name: string
  kind?: PoolKind
  target?: PoolTarget
  color?: SectionColor
  tags: string[]
  sources?: { source: PoolSource; tags?: string[] }[]
  count?: number | [number, number]
  popularity?: number
  pick?: 'flat' | 'popular'
  weight?: ArtistWeight
  genders?: GenderPick[]
  children?: GachaFilePool[]
  exclude?: string[]
}
export interface GachaFile {
  $schema: typeof GACHA_SCHEMA_ID
  name: string
  pools: GachaFilePool[]
}

export function toFile(c: GachaCollection, excludeOf: (poolId: string) => readonly string[]): GachaFile {
  const one = (p: GachaPool): GachaFilePool => {
    const f: GachaFilePool = { name: p.name, kind: p.kind, target: p.target, color: p.color, tags: [...(p.picked ?? [])], count: [...p.count] as [number, number], popularity: p.popularity }
    if (p.source.length) f.sources = p.source.map((source, i) => (source.kind === 'artists' ? { source: structuredClone(source) } : { source: structuredClone(source), tags: [...(p.sourceTags?.[i] ?? [])] }))
    if (p.kind === 'artist') f.weight = p.weight ?? 'none'
    if (p.kind === 'char') {
      f.genders = structuredClone(p.genders ?? ['canon'])
      f.children = (p.children ?? []).map(one)
    }
    const ex = excludeOf(p.id)
    if (ex.length) f.exclude = [...ex]
    return f
  }
  return { $schema: GACHA_SCHEMA_ID, name: c.name, pools: c.pools.map(one) }
}

const POOL_KEYS = new Set(['name', 'kind', 'target', 'color', 'tags', 'sources', 'source', 'count', 'popularity', 'pick', 'weight', 'genders', 'children', 'exclude'])
const FILE_KEYS = new Set(['$schema', 'name', 'pools'])
const GENDER_PICKS: readonly string[] = ['canon', 'female', 'male', 'other']
/** Shared by gacha import and random block rules so a new gender pick is accepted by both. */
export function readGenderPicks(v: unknown): GenderPick[] {
  const out: GenderPick[] = []
  for (const x of Array.isArray(v) ? v : []) {
    const g: GenderPick | undefined = typeof x === 'string' ? (GENDER_PICKS.includes(x.trim()) ? (x.trim() as GenderPick) : undefined) : cleanGenderDef(x)
    if (g && !out.some((o) => genderPickKey(o) === genderPickKey(g))) out.push(g)
  }
  return out
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : [])

export interface ImportResult {
  collection: GachaCollection
  excludes: Record<string, string[]>
  issues: string[]
}

/** Legacy files store all entries in tags; an unavailable artist collection must fall back to its exported names. */
export function fromFile(raw: unknown, known: (tag: string) => boolean, artistColl: (id: string) => boolean = () => false): ImportResult | { error: string } {
  if (!isObj(raw)) return { error: tr('gacha.gacha.notAJSONObject') }
  if (!Array.isArray(raw.pools) || !raw.pools.length) return { error: tr('gacha.gacha.missingPoolsPoolList') }
  const issues: string[] = []
  if (raw.$schema !== undefined && raw.$schema !== GACHA_SCHEMA_ID) issues.push(tr('gacha.gacha.schemaIsReadAs', { v0: String(raw.$schema), v1: GACHA_SCHEMA_ID }))
  const dropped = new Set(Object.keys(raw).filter((k) => !FILE_KEYS.has(k)))
  const excludes: Record<string, string[]> = {}
  const unknownTags: string[] = []

  const readPool = (rp: Record<string, unknown>, i: number, child: boolean): GachaPool => {
    for (const k of Object.keys(rp)) if (!POOL_KEYS.has(k)) dropped.add(k)
    const name = typeof rp.name === 'string' && rp.name.trim() ? rp.name.trim() : tr('gacha.gacha.pool', { v0: i + 1 })
    let kind: PoolKind = rp.kind === 'artist' || rp.kind === 'char' ? rp.kind : 'tag'
    if (rp.kind !== undefined && !['tag', 'artist', 'char'].includes(String(rp.kind))) issues.push(tr('gacha.gacha.unknownTypeForTreatedAsATagPool', { v0: name, v1: String(rp.kind) }))
    if (child && kind !== 'tag') {
      issues.push(tr('gacha.gacha.isAChildPoolOfACharacterPoolAnd', { v0: name }))
      kind = 'tag'
    }
    const target: PoolTarget = kind === 'tag' && rp.target === 'uc' && !child ? 'uc' : 'prompt'
    const clean = (list: string[]) => [...new Set(list.map((t) => (kind === 'artist' ? t.replace(/^artist:/i, '').trim() : t)))]
    const picked = clean(strs(rp.tags))
    const sources: { source: PoolSource; tags: string[] }[] = []
    if (Array.isArray(rp.sources))
      for (const s of rp.sources) {
        const src = isObj(s) ? cleanSource(s.source) : null
        if (!src) continue
        const tags = clean(strs(isObj(s) ? s.tags : []))
        if (isLiveSource(src) && kind !== 'artist') issues.push(tr('gacha.gacha.isNotAnArtistPoolRemovedTheArtistLibrary', { v0: name }))
        else if (src.kind === 'artistColl' && !artistColl(src.coll)) {
          for (const t of tags) if (!picked.includes(t)) picked.push(t)
          issues.push(tr('gacha.gacha.theArtistCollectionForIsUnavailableLocallyAddedIts', { v0: name, v1: tags.length, count: tags.length }))
        } else sources.push({ source: src, tags: isLiveSource(src) ? [] : tags })
      }
    if (kind !== 'artist') for (const t of [...picked, ...sources.flatMap((s) => s.tags)]) if (!known(t) && !unknownTags.includes(t)) unknownTags.push(t)
    let popularity = 0
    if (typeof rp.popularity === 'number' && Number.isFinite(rp.popularity)) {
      popularity = clampPop(rp.popularity)
      if (popularity !== rp.popularity) issues.push(tr('gacha.gacha.adjustedDrawMethodForFromTo1To1', { v0: name, v1: rp.popularity, v2: popularity }))
    } else if (rp.popularity !== undefined) issues.push(tr('gacha.gacha.drawMethodForIsNotANumberSetTo', { v0: name, v1: String(rp.popularity) }))
    else if (rp.pick === 'popular' || rp.pick === 'flat') popularity = popOfPick(rp.pick)
    else if (rp.pick !== undefined) issues.push(tr('gacha.gacha.unknownDrawMethodForSetToUniformRandom', { v0: name, v1: String(rp.pick) }))
    const color = typeof rp.color === 'string' && rp.color in SECTION_COLORS ? (rp.color as SectionColor) : undefined
    const size = new Set([...picked, ...sources.flatMap((s) => s.tags)]).size
    const pool = newPool(kind, target, {
      name,
      ...(color ? { color } : {}),
      popularity,
      count: normalizeCount(rp.count, size),
      source: sources.map((s) => s.source),
      sourceTags: sources.map((s) => s.tags),
      picked,
      syncedAt: Date.now(),
    })
    if (!pool.tags.length && !pool.source.some(isLiveSource)) issues.push(tr('gacha.gacha.hasNoContentCreatedAnEmptyPool', { v0: name }))
    if (kind === 'artist') pool.weight = rp.weight === 'main' || rp.weight === 'rand' || rp.weight === 'none' ? rp.weight : 'none'
    if (kind === 'char') {
      const g = readGenderPicks(rp.genders)
      pool.genders = g.length ? g : ['canon']
      pool.children = Array.isArray(rp.children) ? rp.children.filter(isObj).map((c, k) => readPool(c, k, true)) : []
    }
    const ex = strs(rp.exclude)
    if (ex.length) excludes[pool.id] = ex
    return pool
  }

  const pools: GachaPool[] = []
  raw.pools.forEach((rp, i) => {
    if (!isObj(rp)) return issues.push(tr('gacha.gacha.poolIsNotAnObjectSkipped', { v0: i + 1 }))
    pools.push(readPool(rp, i, false))
  })
  if (!pools.length) return { error: tr('gacha.gacha.noUsablePools') }
  if (unknownTags.length) issues.push(tr('gacha.gacha.importedTagsAbsentFromTheTagLibraryChipsMarked', { v0: unknownTags.length, v1: unknownTags.slice(0, 4).join('、'), v2: unknownTags.length > 4 ? ' …' : '', count: unknownTags.length }))
  dropped.delete('source')
  if (dropped.size) issues.push(tr('gacha.gacha.ignoredUnknownFields', { v0: [...dropped].join('、') }))
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : tr('gacha.gacha.importedCollection')
  return { collection: { id: newId('gc'), name, pools, createdAt: Date.now() }, excludes, issues }
}

export function normalizeCount(v: unknown, size: number): Count {
  if (typeof v === 'number' && Number.isFinite(v)) {
    const n = Math.max(0, Math.round(v))
    return [n, n]
  }
  if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) {
    const [a, b] = (v as number[]).map((x) => Math.max(0, Math.round(x)))
    return [Math.min(a, b), Math.max(a, b)]
  }
  return size === 0 ? [1, 1] : [Math.min(1, size), Math.min(1, size)]
}

/** The one validator for a stored / imported pool source; gacha import and random block rules both use it, so a new source kind is never dropped by only one of them. */
export function cleanSource(s: unknown): PoolSource | null {
  if (!isObj(s)) return null
  const min = typeof s.minCount === 'number' ? s.minCount : undefined
  if (s.kind === 'list' && (s.list === 'a' || s.list === 'b' || s.list === 'c') && typeof s.path === 'string') return { kind: 'list', list: s.list, path: s.path, ...(min !== undefined ? { minCount: min } : {}) }
  if (s.kind === 'mylist' && typeof s.list === 'string' && typeof s.node === 'string') return { kind: 'mylist', list: s.list, node: s.node }
  if (s.kind === 'artists') return cleanArtistsSource(s)
  if (s.kind === 'artistColl' && typeof s.coll === 'string') return { kind: 'artistColl', coll: s.coll }
  if (s.kind === 'work' && typeof s.work === 'string') return { kind: 'work', work: s.work, ...(min !== undefined ? { minCount: min } : {}) }
  if (s.kind === 'chars') return { kind: 'chars', ...(min !== undefined ? { minCount: CHAR_MIN_OPTIONS.filter((o) => o <= min).pop() ?? 0 } : {}) }
  return null
}

const POOL_SCHEMA_PROPS = {
  name: { type: 'string', get description() { return tr('gacha.gacha.poolNameExportedBlockNameEGLocationLight') } },
  target: { enum: ['prompt', 'uc'], default: 'prompt', get description() { return tr('gacha.gacha.promptPositiveUcNegativeArtistAndCharacterPoolsMust') } },
  color: { enum: Object.keys(SECTION_COLORS), get description() { return tr('gacha.gacha.blockColor') } },
  tags: {
    type: 'array',
    items: { type: 'string' },
    get description() { return tr('gacha.gacha.tagsInThePoolUsingDanbooruNamesWithSpaces') },
  },
  count: {
    get description() { return tr('gacha.gacha.drawCountWithoutReplacementANumberFixedCountMin') },
    oneOf: [
      { type: 'integer', minimum: 0 },
      { type: 'array', items: { type: 'integer', minimum: 0 }, minItems: 2, maxItems: 2 },
    ],
  },
  popularity: {
    type: 'number',
    minimum: -1,
    maximum: 1,
    default: 0,
    get description() { return tr('gacha.gacha.drawMethodProbabilityIsProportionalToTheDanbooruPost') },
  },
  exclude: { type: 'array', items: { type: 'string' }, get description() { return tr('gacha.gacha.tagsExcludedFromFutureDraws') } },
  sources: {
    type: 'array',
    get description() { return tr('gacha.gacha.optionalSourcesAICanListTagsDirectlyArtistPools') },
  },
} as const

export const GACHA_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: GACHA_SCHEMA_ID,
  get title() { return tr('gacha.gacha.promptDeskPoolCollection') },
  get description() { return tr('gacha.gacha.aCollectionContainsPoolsEachDrawSamplesEachPool') },
  type: 'object',
  required: ['$schema', 'name', 'pools'],
  additionalProperties: false,
  properties: {
    $schema: { const: GACHA_SCHEMA_ID },
    name: { type: 'string', get description() { return tr('gacha.gacha.collectionNameEGRainyRooftop') } },
    pools: {
      type: 'array',
      minItems: 1,
      get description() { return tr('gacha.gacha.drawFromTopToBottom') },
      items: {
        type: 'object',
        required: ['name', 'tags'],
        additionalProperties: false,
        properties: {
          ...POOL_SCHEMA_PROPS,
          kind: {
            enum: ['tag', 'artist', 'char'],
            default: 'tag',
            get description() { return tr('gacha.gacha.tagTagPoolArtistArtistPoolArtistNamesExport') },
          },
          weight: { enum: ['none', 'main', 'rand'], default: 'none', get description() { return tr('gacha.gacha.artistPoolNoneNoWeightsMainFirstArtist1') } },
          genders: {
            type: 'array',
            items: {
              anyOf: [
                { enum: ['canon', 'female', 'male', 'other'] },
                {
                  type: 'object',
                  required: ['gender', 'name', 'tags'],
                  additionalProperties: false,
                  properties: { gender: { enum: ['female', 'male', 'other'] }, name: { type: 'string' }, tags: { type: 'array', items: { type: 'string' }, minItems: 1 } },
                },
              ],
            },
            get description() { return tr('gacha.gacha.characterPoolRandomlyChooseAGenderFromTheseOptions') },
          },
          children: {
            type: 'array',
            get description() { return tr('gacha.gacha.characterPoolChildTagPoolsDrawnOnceForEach') },
            items: { type: 'object', required: ['name', 'tags'], additionalProperties: false, properties: POOL_SCHEMA_PROPS },
          },
        },
      },
    },
  },
} as const
