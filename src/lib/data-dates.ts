import { t as tr } from '@/i18n'
import dates from '@/assets/data-dates.json'

export type DateKind = 'fetched' | 'until' | 'edited'
export const KIND_LABEL: Record<DateKind, string> = { get fetched() { return tr('dataDates.fetched') }, get until() { return tr('dataDates.until') }, get edited() { return tr('dataDates.updated') } }

export interface DataDateRow {
  key: string
  label: string
  source: string
  kind: DateKind
}

export const DATA_DATE_GROUPS: { title: string; rows: DataDateRow[] }[] = [
  {
    get title() { return tr('dataDates.tagLibrary') },
    rows: [
      { key: 'tags', get label() { return tr('dataDates.tagsAndCounts') }, source: 'Danbooru', kind: 'fetched' },
      { key: 'naiOld', get label() { return tr('dataDates.legacyNaiTags') }, get source() { return tr('dataDates.naiCompletionCheck') }, kind: 'fetched' },
      { key: 'ratings', get label() { return tr('dataDates.ratings') }, source: 'isek-ai/danbooru-tags-2024', kind: 'until' },
      { key: 'cooc', get label() { return tr('dataDates.cooccurrence') }, source: 'newtextdoc1111/danbooru-tag-csv', kind: 'until' },
      { key: 'chars', get label() { return tr('dataDates.characterWorksAndGenders') }, get source() { return tr('dataDates.postStatistics') }, kind: 'until' },
      { key: 'tree', get label() { return tr('dataDates.categoriesAndNsfw') }, get source() { return tr('dataDates.curated') }, kind: 'edited' },
      { key: 'zh', get label() { return tr('dataDates.chineseNames') }, get source() { return tr('dataDates.translated') }, kind: 'edited' },
      { key: 'wiki', get label() { return tr('dataDates.chineseDescriptions') }, get source() { return tr('dataDates.written') }, kind: 'edited' },
    ],
  },
  {
    get title() { return tr('dataDates.artistLibrary') },
    rows: [
      { key: 'artists', get label() { return tr('dataDates.artistsAndAliases') }, source: 'Danbooru', kind: 'fetched' },
      { key: 'artistsPop', get label() { return tr('dataDates.artistPopularity') }, source: 'isek-ai/danbooru-tags-2024', kind: 'until' },
      { key: 'artistsTop', get label() { return tr('dataDates.topArtistImages') }, source: 'Danbooru', kind: 'fetched' },
    ],
  },
  {
    get title() { return tr('dataDates.lengthMeter') },
    rows: [
      { key: 'tokenizer', get label() { return tr('dataDates.v5Vocabulary') }, source: 'Qwen/Qwen3.5-0.8B', kind: 'fetched' },
      { key: 'tokenizerT5', get label() { return tr('dataDates.v4Vocabulary') }, source: 'google/t5_xxl_true_nli_mixture', kind: 'fetched' },
    ],
  },
]

export const DATA_DATES: Record<string, string> = dates
