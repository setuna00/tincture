import { afterEach, expect, it } from 'vitest'
import { effectiveChipLang, setLang } from '@/i18n'
import { blankDoc, introDoc, sampleDoc } from '@/store/sample'
import { exportDoc } from './nai'
import { dupIndex } from './nai-length'
import { GENDER_PRESETS, genderLabel, valueOfDef } from './gender'
import { loadWikiZh } from './wiki-zh-pack'

afterEach(() => setLang('zh'))

it('creates English examples with original tags without changing existing documents or exported prompts', async () => {
  const chinese = sampleDoc()
  const saved = structuredClone(chinese)
  await setLang('en')
  const english = sampleDoc()
  expect(chinese).toEqual(saved)
  expect(english.characters.map((c) => c.name)).toEqual(['frieren', 'fern (sousou no frieren)', 'stark (sousou no frieren)'])
  expect(english.characters[0].work).toBe('sousou no frieren')
  expect(exportDoc(english).map((b) => b.text)).toEqual(exportDoc(chinese).map((b) => b.text))
  expect(JSON.stringify(introDoc())).not.toMatch(/\p{Script=Han}/u)
  expect(blankDoc().meta.title).toBe('Untitled')
})

it('uses original preset tags while preserving custom gender names', async () => {
  const preset = valueOfDef(GENDER_PRESETS[0])
  const custom = { gender: 'female' as const, genderExtra: { name: '自己的称呼', tags: ['genderswap (mtf)'] } }
  await setLang('en')
  expect(genderLabel(preset)).toBe('genderswap (mtf)')
  expect(genderLabel(custom)).toBe('自己的称呼')
  expect(genderLabel({ gender: 'female' })).toBe('Female')
  await setLang('zh')
  expect(genderLabel(preset)).toBe('女体化')
})

it('restores every saved chip language after switching back to Chinese', async () => {
  for (const saved of ['en-zh', 'zh-en', 'en', 'zh'] as const) {
    await setLang('en')
    expect(effectiveChipLang(saved)).toBe('en')
    await setLang('zh')
    expect(effectiveChipLang(saved)).toBe(saved)
  }
})

it('does not start a Chinese wiki pack request in English', async () => {
  await setLang('en')
  // A request would require location in this Node test environment.
  expect(await loadWikiZh()).toBeNull()
})

it('does not reuse duplicate labels from a different language', async () => {
  const doc = sampleDoc()
  const zh = dupIndex(doc)
  await setLang('en')
  const en = dupIndex(doc)
  expect(en).not.toBe(zh)
  expect([...en.chips.values()].flat().join(' ')).toContain('Quality Tags')
  await setLang('zh')
  expect(dupIndex(doc)).toBe(zh)
})
