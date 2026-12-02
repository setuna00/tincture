import { t as tr } from '@/i18n'
import { artistsSourceName, DEFAULT_ARTIST_SOURCE, DEFAULT_MIN_COUNT, withContent, type ArtistWeight, type Count, type GachaCollection, type GachaPool, type GenderPick, type PoolKind, type PoolSource } from './gacha'
import type { SectionColor } from '@/types'

export interface GachaTemplate extends GachaCollection {
  summary: string
}

export type Resolve = (s: PoolSource) => string[] | null | undefined

interface PoolDef {
  id: string
  name: string
  color: SectionColor
  kind?: PoolKind
  path?: string
  source?: PoolSource
  count: Count
  popularity: number
  weight?: ArtistWeight
  genders?: GenderPick[]
}

const list = (path: string): PoolSource => ({ kind: 'list', list: 'b', path, minCount: DEFAULT_MIN_COUNT })

const DEFS: { id: string; name: string; pools: PoolDef[] }[] = [
  {
    id: 'tpl:char',
    get name() { return tr('gacha.gachaTemplates.character') },
    pools: [{ id: 'tpl-char', get name() { return tr('gacha.gachaTemplates.character') }, color: 'fuchsia', kind: 'char', source: { kind: 'chars', minCount: 0 }, count: [1, 1], popularity: 0.75, genders: ['canon'] }],
  },
  {
    id: 'tpl:artist',
    get name() { return tr('gacha.gachaTemplates.artist') },
    pools: [{ id: 'tpl-artist', get name() { return tr('gacha.gachaTemplates.artist') }, color: 'rose', kind: 'artist', source: DEFAULT_ARTIST_SOURCE, count: [3, 3], popularity: 0, weight: 'none' }],
  },
  {
    id: 'tpl:scene',
    get name() { return tr('gacha.gachaTemplates.scene') },
    pools: [
      { id: 'tpl-scene-place', get name() { return tr('gacha.gachaTemplates.location') }, color: 'teal', path: '场景/地点', count: [1, 1], popularity: 0.5 },
      { id: 'tpl-scene-time', get name() { return tr('gacha.gachaTemplates.weatherAndTime') }, color: 'green', path: '场景/天气时间', count: [0, 1], popularity: 0.5 },
      { id: 'tpl-scene-light', get name() { return tr('gacha.gachaTemplates.light') }, color: 'indigo', path: '画面/光影色彩/光', count: [1, 1], popularity: 0.5 },
      { id: 'tpl-scene-camera', get name() { return tr('gacha.gachaTemplates.compositionAndCamera') }, color: 'sky', path: '画面/构图镜头', count: [0, 1], popularity: 0.5 },
    ],
  },
  {
    id: 'tpl:people',
    get name() { return tr('gacha.gachaTemplates.people') },
    pools: [
      { id: 'tpl-people-outfit', get name() { return tr('gacha.gachaTemplates.clothing') }, color: 'violet', path: '外观/服装/按类型/成套服装', count: [1, 1], popularity: 0.5 },
      { id: 'tpl-people-hair', get name() { return tr('gacha.gachaTemplates.hairstyle') }, color: 'pink', path: '外观/头发/发型', count: [0, 1], popularity: 0.5 },
      { id: 'tpl-people-face', get name() { return tr('gacha.gachaTemplates.expression') }, color: 'amber', path: '表情动作/表情', count: [1, 1], popularity: 0.5 },
      { id: 'tpl-people-pose', get name() { return tr('gacha.gachaTemplates.pose') }, color: 'orange', path: '表情动作/姿势', count: [1, 1], popularity: 0.5 },
      { id: 'tpl-people-gaze', get name() { return tr('gacha.gachaTemplates.gaze') }, color: 'lime', path: '表情动作/视线', count: [0, 1], popularity: 0.5 },
    ],
  },
]

export const TEMPLATE_IDS = DEFS.map((d) => d.id)
export const DEFAULT_TEMPLATE = DEFS[0].id

const fmt = (n: number) => n.toLocaleString('en-US')

export function gachaTemplates(resolve: Resolve): GachaTemplate[] {
  return DEFS.map((d) => {
    const pools = d.pools.map((p): GachaPool => {
      const source = p.source ?? list(p.path!)
      return withContent({
        id: p.id,
        name: p.name,
        color: p.color,
        kind: p.kind ?? 'tag',
        target: 'prompt',
        tags: [],
        source: [source],
        sourceTags: [resolve(source) ?? []],
        picked: [],
        syncedAt: 0,
        count: p.count,
        popularity: p.popularity,
        ...(p.weight ? { weight: p.weight } : {}),
        ...(p.genders ? { genders: p.genders } : {}),
      })
    })
    const one = pools.length === 1 ? pools[0] : null
    const summary = one?.kind === 'char' ? tr('gacha.gachaTemplates.allCharacters', { v0: fmt(one.tags.length) }) : one?.kind === 'artist' ? artistsSourceName(one.source[0] as Extract<PoolSource, { kind: 'artists' }>) : pools.map((p) => p.name).join(' · ')
    return { id: d.id, name: d.name, createdAt: 0, pools, summary }
  })
}
