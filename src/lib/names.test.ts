import { describe, expect, it } from 'vitest'
import { dedupeNames, freeName, nameTaken, sameName } from './names'

describe('不能重名', () => {
  it('比较去掉首尾空格、不分大小写', () => {
    expect(sameName(' Frieren ', 'frieren')).toBe(true)
    expect(sameName('外观', '外观 2')).toBe(false)
  })
  it('freeName：没撞就原样，撞了取最小的空号', () => {
    expect(freeName('外观', ['正面'])).toBe('外观')
    expect(freeName('外观', ['外观', '外观 3'])).toBe('外观 2')
    expect(freeName(' 外观 ', ['外观', '外观 2'])).toBe('外观 3')
    expect(freeName('Look', ['look'])).toBe('Look 2')
  })
  it('nameTaken：排除自己', () => {
    const list = [{ id: 'a', n: '芙莉莲' }, { id: 'b', n: '菲伦' }]
    expect(nameTaken(list, '芙莉莲', (x) => x.n, 'a')).toBeUndefined()
    expect(nameTaken(list, '芙莉莲 ', (x) => x.n, 'b')?.id).toBe('a')
  })
  it('dedupeNames：最早建的留原名，其余按先后加序号，跳过已有的号', () => {
    const list = [
      { id: 'c', n: '樱花下的师徒 ⑂', at: 3 },
      { id: 'a', n: '樱花下的师徒 ⑂', at: 1 },
      { id: 'b', n: '樱花下的师徒 ⑂ 2', at: 2 },
      { id: 'd', n: '樱花下的师徒 ⑂', at: 4 },
      { id: 'e', n: '独一份', at: 5 },
    ]
    const out = dedupeNames(list, (x) => x.n, (x) => x.at)
    expect([...out]).toEqual([
      ['c', '樱花下的师徒 ⑂ 3'],
      ['d', '樱花下的师徒 ⑂ 4'],
    ])
    expect(dedupeNames([{ id: 'x', n: 'A', at: 0 }], (x) => x.n, (x) => x.at).size).toBe(0)
  })
})
