import { describe, expect, it } from 'vitest'
import { buildSimilarIndex, similarArtists, SIMILAR_TOP, type SimilarFile } from './artist-similar'

const { readFileSync, statSync } = (await import(/* @vite-ignore */ `node:${'fs'}`)) as {
  readFileSync(p: URL): Uint8Array
  statSync(p: URL): { size: number }
}
const { gunzipSync } = (await import(/* @vite-ignore */ `node:${'zlib'}`)) as { gunzipSync(b: Uint8Array): Uint8Array }
const asset = (f: string) => new URL(`../assets/artists/${f}`, import.meta.url)
const gz = <T>(f: string) => JSON.parse(new TextDecoder().decode(gunzipSync(readFileSync(asset(f))))) as T

describe('相似画师表', () => {
  const names = ['a', 'b', 'c', 'd']
  const file: SimilarFile = { v: 1, q: [0, 2], by: { mix: [[2, 1], [0]], tag: [[1, 2], [0, 3]], img: [[2], []] } }

  it('按名字查：下标换成名字，按三种算法分开；没有数据的算法是空表', () => {
    const idx = buildSimilarIndex(file, names)
    expect(similarArtists(idx, 'a', 'mix')).toEqual(['c', 'b'])
    expect(similarArtists(idx, 'a', 'tag')).toEqual(['b', 'c'])
    expect(similarArtists(idx, 'c', 'img')).toEqual([])
    expect(similarArtists(idx, 'c', 'tag', 1)).toEqual(['a'])
  })
  it('不在表里的画师查不到（undefined，不是空表）', () => {
    const idx = buildSimilarIndex(file, names)
    expect(similarArtists(idx, 'b', 'mix')).toBeUndefined()
    expect(similarArtists(idx, 'zzz', 'mix')).toBeUndefined()
  })

  describe('随程序发的 similar.json.gz', () => {
    const real = gz<SimilarFile>('similar.json.gz')
    const list = gz<{ names: string }>('list.json.gz').names.split('\n')
    const idx = buildSimilarIndex(real, list)

    it('小于 1 MB，每位最多 24 位，不含自己', () => {
      expect(statSync(asset('similar.json.gz')).size).toBeLessThan(1024 * 1024)
      expect(idx.size).toBeGreaterThan(3500)
      for (const [name, row] of idx) for (const l of Object.values(row)) {
        expect(l.length).toBeLessThanOrEqual(SIMILAR_TOP)
        expect(l).not.toContain(name)
      }
    })
    it('misaki kurehito：综合前 10 位里有 tomose shunsaku、ootomo takuji', () => {
      const top10 = similarArtists(idx, 'misaki kurehito', 'mix', 10)
      expect(top10).toContain('tomose shunsaku')
      expect(top10).toContain('ootomo takuji')
    })
  })
})
