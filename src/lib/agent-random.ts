// Agent-facing random section rules: the same shape goes into insert_random / edit_random and comes back in read_document.
import type { RandomRule } from '@/types'
import { clampPop, clampW, DEFAULT_ARTIST_TOP, DEFAULT_MIN_COUNT, POP_MAX, POP_MIN, W_MAX, W_MIN, type GenderPick, type PoolKind, type PoolSource } from './gacha'
import type { GenderDef } from './gender'
import { charWorksOf, defaultRule } from './random-block'

export class AgentRuleError extends Error {}

export type AgentKind = 'artist' | 'tag' | 'character'
export const AGENT_KIND: Record<PoolKind, AgentKind> = { artist: 'artist', tag: 'tag', char: 'character' }
const POOL_KIND: Record<AgentKind, PoolKind> = { artist: 'artist', tag: 'tag', character: 'char' }

export interface AgentRuleArgs {
  kind?: unknown
  sources?: unknown
  works?: unknown
  picked?: unknown
  exclude?: unknown
  count?: unknown
  popularity?: unknown
  weight?: unknown
  weight_main?: unknown
  weight_rest?: unknown
  weight_range?: unknown
  genders?: unknown
}

export interface AgentRule {
  kind: AgentKind
  sources?: PoolSource[]
  works?: string[]
  picked?: string[]
  exclude?: string[]
  count: number | [number, number]
  popularity: number
  weight?: string
  weight_main?: number
  weight_rest?: number
  weight_range?: [number, number]
  genders?: string[]
}

export interface AgentRuleEnv {
  /** Tags of a snapshot source (built-in category, work); null when it does not exist. */
  snapshot(s: PoolSource): string[] | null
  myList(list: string, node: string): 'ok' | 'no-list' | 'no-node'
  /** Collection id for an id or a title; null when there is none. */
  collection(ref: string): string | null
  /** Extended genders the user has turned on. */
  genders: readonly GenderDef[]
}

export const ARTIST_BY = ['count', 'rep', 'hit', 'total'] as const
export const ARTIST_MIN_POSTS = [0, 100, 500, 1000] as const
export const ARTIST_TOPS = [0, 500, 1000, 2000] as const
const BASIC_GENDERS = ['canon', 'female', 'male', 'other'] as const

const fail = (msg: string): never => {
  throw new AgentRuleError(msg)
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isInt = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v >= 0

function strList(v: unknown, field: string, artist: boolean): string[] {
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) fail(`\`${field}\` must be an array of strings.`)
  const out: string[] = []
  for (const raw of v as string[]) {
    const t = (artist ? raw.replace(/^\s*artist:/i, '') : raw).trim()
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

export function agentKind(v: unknown): PoolKind {
  if (v === 'artist' || v === 'tag' || v === 'character') return POOL_KIND[v]
  return fail('`kind` must be "artist", "tag" or "character".')
}

const sameSource = (a: PoolSource, b: PoolSource) => JSON.stringify(a) === JSON.stringify(b) || (a.kind === 'artists' && b.kind === 'artists')

function readSource(raw: unknown, kind: PoolKind, env: AgentRuleEnv): { source: PoolSource; tags: string[] } {
  if (!isObj(raw)) return fail('Each source must be an object with a `kind`.')
  const k = raw.kind
  if (kind === 'artist') {
    if (k === 'artists') {
      const by = raw.by ?? (raw.minCount !== undefined ? 'count' : 'rep')
      if (!(ARTIST_BY as readonly unknown[]).includes(by)) fail('Artist library `by` must be "count", "rep", "hit" or "total".')
      if (by === 'count') {
        if (raw.top !== undefined) fail('Artist library ranked by post count takes `minCount`, not `top`.')
        const min = raw.minCount ?? DEFAULT_MIN_COUNT
        if (!(ARTIST_MIN_POSTS as readonly unknown[]).includes(min)) fail(`Artist library \`minCount\` must be one of ${ARTIST_MIN_POSTS.join(', ')}.`)
        return { source: { kind: 'artists', minCount: min as number }, tags: [] }
      }
      if (raw.minCount !== undefined) fail('Artist library ranked by popularity takes `top`, not `minCount`.')
      const top = raw.top ?? DEFAULT_ARTIST_TOP
      if (!(ARTIST_TOPS as readonly unknown[]).includes(top)) fail(`Artist library \`top\` must be one of ${ARTIST_TOPS.join(', ')} (0 = all).`)
      return { source: { kind: 'artists', by: by as 'rep' | 'hit' | 'total', top: top as number }, tags: [] }
    }
    if (k === 'artistColl') {
      const ref = typeof raw.coll === 'string' ? raw.coll.trim() : ''
      const id = ref ? env.collection(ref) : null
      if (!id) fail(`No artist collection "${ref}"; list_lists shows artist_collections.`)
      return { source: { kind: 'artistColl', coll: id! }, tags: [] }
    }
    return fail('Artist random sources are { "kind": "artists", … } or { "kind": "artistColl", "coll": … }.')
  }
  if (kind === 'tag') {
    if (k === 'list') {
      const list = raw.list
      const path = typeof raw.path === 'string' ? raw.path.split('/').map((s) => s.trim()).filter(Boolean).join('/') : ''
      if (list !== 'a' && list !== 'b' && list !== 'c') fail('Category `list` must be "a", "b" or "c" (as in browse_categories).')
      if (!path) fail('Category `path` is required (a path from browse_categories).')
      const source: PoolSource = { kind: 'list', list: list as 'a' | 'b' | 'c', path, minCount: DEFAULT_MIN_COUNT }
      const tags = env.snapshot(source)
      if (!tags) fail(`No category "${path}" in list "${list}"; browse_categories shows the paths.`)
      return { source, tags: tags! }
    }
    if (k === 'mylist') {
      const list = typeof raw.list === 'string' ? raw.list.trim() : ''
      const node = typeof raw.node === 'string' ? raw.node.trim() : ''
      const found = list ? env.myList(list, node) : 'no-list'
      if (found === 'no-list') fail(`No list "${list}"; list_lists shows the ids.`)
      if (found === 'no-node') fail(`No node "${node}" in list "${list}"; read_list shows the node ids.`)
      return { source: { kind: 'mylist', list, node }, tags: [] }
    }
    return fail('Tag random sources are { "kind": "list", "list", "path" } (built-in categories) or { "kind": "mylist", "list", "node" } (user lists).')
  }
  return fail('Character random sections take `works`, not `sources`.')
}

function readCount(v: unknown, kind: PoolKind): [number, number] {
  let c: [number, number] | null = null
  if (isInt(v)) c = [v, v]
  else if (Array.isArray(v) && v.length === 2 && v.every(isInt)) c = [Math.min(v[0], v[1]), Math.max(v[0], v[1])]
  if (!c) return fail('`count` must be a whole number ≥ 0 or [min, max].')
  if (kind === 'char' && (c[0] !== 1 || c[1] !== 1)) fail('A character random section always draws 1; add another one for more characters.')
  return c
}

function readWeight(v: unknown, field: string): number {
  if (!isNum(v) || v < W_MIN || v > W_MAX) fail(`\`${field}\` must be between ${W_MIN} and ${W_MAX}.`)
  return clampW(v as number)
}

function readGenders(v: unknown, env: AgentRuleEnv): GenderPick[] {
  if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string')) fail('`genders` must be a non-empty array of strings.')
  const out: GenderPick[] = []
  for (const raw of v as string[]) {
    const name = raw.trim()
    const basic = BASIC_GENDERS.find((g) => g === name.toLowerCase())
    const ext = basic ? null : env.genders.find((g) => g.name.toLowerCase() === name.toLowerCase())
    if (!basic && !ext) fail(`Unknown gender "${name}"; use canon, female, male, other${env.genders.length ? ` or one of: ${env.genders.map((g) => g.name).join(', ')}` : ''}.`)
    const g: GenderPick = basic ?? { gender: ext!.gender, name: ext!.name, tags: [...ext!.tags] }
    if (!out.some((o) => JSON.stringify(o) === JSON.stringify(g))) out.push(g)
  }
  return out
}

/** Rule fields that changed; insert reports everything given, edit maps them to the panel's redraw. */
export interface RuleChange {
  scope: boolean
  count: boolean
  weight: boolean
  genders: boolean
}

/** Without base: a new section of that kind, missing fields from defaultRule. With base: only the given fields change. */
export function ruleFromAgent(a: AgentRuleArgs, env: AgentRuleEnv, base?: RandomRule): { rule: RandomRule; change: RuleChange } {
  const kind = base ? base.kind : agentKind(a.kind)
  if (base && a.kind !== undefined && agentKind(a.kind) !== base.kind) fail(`This is ${base.kind === 'artist' ? 'an' : 'a'} ${AGENT_KIND[base.kind]} random section; its kind cannot change. Insert a new one with insert_random instead.`)
  const rule: RandomRule = structuredClone(base ?? defaultRule(kind))
  const change: RuleChange = { scope: false, count: false, weight: false, genders: false }
  const only = (field: keyof AgentRuleArgs, kinds: PoolKind[]) => {
    if (a[field] !== undefined && !kinds.includes(kind)) fail(`\`${field}\` does not apply to ${AGENT_KIND[kind]} random sections.`)
    return a[field] !== undefined
  }
  if (only('sources', ['artist', 'tag'])) {
    if (!Array.isArray(a.sources)) fail('`sources` must be an array.')
    const read: { source: PoolSource; tags: string[] }[] = []
    for (const s of a.sources as unknown[]) {
      const r = readSource(s, kind, env)
      if (r.source.kind === 'artists' && read.some((x) => x.source.kind === 'artists')) fail('Only one artist library source fits in a section.')
      if (!read.some((x) => sameSource(x.source, r.source))) read.push(r)
    }
    rule.source = read.map((r) => r.source)
    rule.sourceTags = read.map((r) => r.tags)
    change.scope = true
  }
  if (only('works', ['char'])) {
    const works = strList(a.works, 'works', false)
    const source = works.map((work) => ({ kind: 'work', work, minCount: 0 }) as const)
    const tags = source.map((s) => {
      const t = env.snapshot(s)
      if (!t?.length) fail(`No characters of the work "${s.work}"; search_tags finds copyright tags.`)
      return t!
    })
    rule.source = works.length ? source : [{ kind: 'chars', minCount: 0 }]
    rule.sourceTags = works.length ? tags : [[]]
    change.scope = true
  }
  if (only('picked', ['artist', 'tag'])) {
    const picked = strList(a.picked, 'picked', kind === 'artist')
    if (picked.length) rule.picked = picked
    else delete rule.picked
    change.scope = true
  }
  if (only('exclude', ['artist', 'tag'])) {
    const off = strList(a.exclude, 'exclude', kind === 'artist')
    if (off.length) rule.off = off
    else delete rule.off
    change.scope = true
  }
  if (a.count !== undefined) {
    rule.count = readCount(a.count, kind)
    change.count = true
  }
  if (a.popularity !== undefined) {
    if (!isNum(a.popularity) || a.popularity < POP_MIN || a.popularity > POP_MAX) fail(`\`popularity\` must be between ${POP_MIN} and ${POP_MAX}.`)
    rule.popularity = clampPop(a.popularity as number)
  }
  if (only('weight', ['artist'])) {
    if (a.weight !== 'none' && a.weight !== 'main' && a.weight !== 'rand') fail('`weight` must be "none", "main" or "rand".')
    rule.weight = a.weight as RandomRule['weight']
    change.weight = true
  }
  if (only('weight_main', ['artist'])) {
    rule.weightMain = readWeight(a.weight_main, 'weight_main')
    change.weight = true
  }
  if (only('weight_rest', ['artist'])) {
    rule.weightRest = readWeight(a.weight_rest, 'weight_rest')
    change.weight = true
  }
  if (only('weight_range', ['artist'])) {
    const r = a.weight_range
    if (!Array.isArray(r) || r.length !== 2) fail('`weight_range` must be [low, high].')
    const [x, y] = (r as unknown[]).map((v) => readWeight(v, 'weight_range'))
    rule.weightRange = [Math.min(x, y), Math.max(x, y)]
    change.weight = true
  }
  if (only('genders', ['char'])) {
    rule.genders = readGenders(a.genders, env)
    change.genders = true
  }
  if (kind === 'tag' && !rule.source.length && !rule.picked?.length) fail('A tag random section needs `sources` or `picked` to draw from.')
  if (kind === 'artist' && !rule.source.length && !rule.picked?.length) fail('An artist random section needs `sources` or `picked` to draw from.')
  return { rule, change }
}

const genderName = (g: GenderPick) => (typeof g === 'string' ? g : g.name)

export function ruleForAgent(rule: RandomRule): AgentRule {
  const [lo, hi] = rule.count
  const out: AgentRule = { kind: AGENT_KIND[rule.kind], count: lo === hi ? lo : [lo, hi], popularity: rule.popularity }
  if (rule.kind === 'char') {
    const works = charWorksOf(rule)
    if (works.length) out.works = works
    out.genders = (rule.genders ?? ['canon']).map(genderName)
    return out
  }
  out.sources = rule.source.map((s) => (s.kind === 'list' ? { kind: 'list', list: s.list, path: s.path } : s.kind === 'artists' && !s.by ? { kind: 'artists', by: 'count', minCount: s.minCount ?? DEFAULT_MIN_COUNT } : s) as PoolSource)
  if (rule.picked?.length) out.picked = [...rule.picked]
  if (rule.off?.length) out.exclude = [...rule.off]
  if (rule.kind === 'artist') {
    out.weight = rule.weight ?? 'none'
    if (rule.weightMain !== undefined) out.weight_main = rule.weightMain
    if (rule.weightRest !== undefined) out.weight_rest = rule.weightRest
    if (rule.weightRange) out.weight_range = [...rule.weightRange]
  }
  return out
}
