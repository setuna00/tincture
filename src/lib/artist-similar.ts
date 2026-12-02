import similarUrl from '@/assets/artists/similar.json.gz?url'
import { loadArtistList } from './artist-db'
import { lazyLoad } from './lazy-load'
import { fetchJsonGz } from './tag-data'

/** Similarity method: rank sum of the other two / style-look tag profile / CLIP thumbnail embedding. */
export type SimilarAlgo = 'mix' | 'tag' | 'img'
export const SIMILAR_ALGOS: readonly SimilarAlgo[] = ['mix', 'tag', 'img']
export const SIMILAR_TOP = 24

/** Built by scripts/build-artist-similar.mjs; all numbers are list.json.gz row indices. */
export interface SimilarFile {
  v: number
  q: number[]
  by: Record<SimilarAlgo, number[][]>
}
/** Artist name -> most similar artist names per method (best first; empty when that method has no data). */
export type SimilarIndex = Map<string, Record<SimilarAlgo, string[]>>

export function buildSimilarIndex(file: SimilarFile, names: readonly string[]): SimilarIndex {
  const out: SimilarIndex = new Map()
  file.q.forEach((qi, k) => {
    const name = names[qi]
    if (name === undefined) return
    const row = {} as Record<SimilarAlgo, string[]>
    for (const a of SIMILAR_ALGOS) row[a] = (file.by[a][k] ?? []).map((i) => names[i]).filter((n): n is string => n !== undefined)
    out.set(name, row)
  })
  return out
}

/** Up to `n` similar artists for `name`; undefined when the artist is not in the table. */
export function similarArtists(index: SimilarIndex, name: string, algo: SimilarAlgo, n = SIMILAR_TOP): string[] | undefined {
  const row = index.get(name)
  return row && row[algo].slice(0, n)
}

let loaded: SimilarIndex | null = null
const abs = (u: string) => new URL(u, location.href).href

export const loadArtistSimilar = lazyLoad(async () => {
  const [file, list] = await Promise.all([fetchJsonGz<SimilarFile>(abs(similarUrl)), loadArtistList()])
  loaded = buildSimilarIndex(file, list.names)
  return loaded
})

/** The table if it has finished loading, for synchronous callers; null before that. */
export const peekArtistSimilar = (): SimilarIndex | null => loaded
