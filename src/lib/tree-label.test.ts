import { afterEach, expect, it } from 'vitest'
import names from '@/assets/tags/tree-en.json'
import zh from '@/locales/zh/discover.json'
import en from '@/locales/en/discover.json'
import { setLang, t } from '@/i18n'
import { treeLabel } from './tree-label'
import type { TreeFile } from './discover'

const { readFileSync } = (await import(/* @vite-ignore */ `node:${'fs'}`)) as { readFileSync(p: URL): Uint8Array }
const { gunzipSync } = (await import(/* @vite-ignore */ `node:${'zlib'}`)) as { gunzipSync(b: Uint8Array): Uint8Array }
const read = (path: string) => new TextDecoder().decode(readFileSync(new URL(path, import.meta.url)))
const packed: TreeFile = JSON.parse(new TextDecoder().decode(gunzipSync(readFileSync(new URL('../assets/tags/tree.json.gz', import.meta.url)))))

afterEach(() => setLang('zh'))

it('covers every packed atom, domain, source heading and built-in list name', () => {
  const required = new Set(['按维度', '按区块', '按身体部位', '未归类'])
  for (const [atom, domain] of packed.atoms) { required.add(atom); required.add(domain) }
  for (const line of read('../../data/tags/tree/atoms.tsv').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).slice(1)) {
    const [atom, domain] = line.split('\t')
    required.add(atom); required.add(domain)
  }
  for (const file of ['a', 'b', 'c']) {
    for (const line of read(`../../data/tags/tree/${file}.txt`).split(/\r?\n/)) {
      const heading = line.match(/^#+\s*(.+)$/)
      if (heading) required.add(heading[1].trim())
    }
  }
  for (const name of required) {
    const english = (names as Record<string, string>)[name]
    expect(english, name).toBeTruthy()
    expect(english, name).not.toMatch(/\p{Script=Han}/u)
  }
  const source = Object.fromEntries(read('../../data/tags/tree/en.tsv').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')))
  expect(names).toEqual(source)
})

it('preserves the Chinese atom descriptions and translates only our own descriptions', () => {
  for (const [atom, , note] of packed.atoms) {
    expect(zh.notes[atom as keyof typeof zh.notes], atom).toBe(note)
    expect(en.notes[atom as keyof typeof en.notes], atom).not.toMatch(/\p{Script=Han}/u)
  }
})

it('switches display names and new default names without changing stored identities', async () => {
  const { untitledName } = await import('./discover')
  const { newNode, toListTree, newList } = await import('./lists')
  const saved = newList('头发', [newNode('发色', ['blue hair'])])
  await setLang('en')
  expect(treeLabel('发色')).toBe('Hair color')
  expect(treeLabel('R18G')).toBe('R18G')
  expect(untitledName([])).toBe('Untitled')
  expect(toListTree(saved).children[0].title).toBe('发色')
  expect(saved.name).toBe('头发')
  expect(t('discover.common.tags', { count: 1 })).toBe('1 tag')
  expect(t('discover.common.tags', { count: 2 })).toBe('2 tags')
  await setLang('zh')
  expect(treeLabel('发色')).toBe('发色')
  expect(untitledName([])).toBe('未命名')
  expect(t('discover.common.tags', { count: 1 })).toBe('1 个 tag')
})
