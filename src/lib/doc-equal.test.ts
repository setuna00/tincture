import { describe, expect, it } from 'vitest'
import { parsePrompt, toChip } from '@/lib/nai'
import { blankDoc } from '@/store/sample'
import { newBlankDoc } from '@/store/new-doc'
import { newDocSettings, usePrefs } from '@/store/prefs'
import { normalizeDoc } from '@/store/doc'
import { t } from '@/i18n'
import { emptyDoc } from './empty-doc'
import { hasChips, isUnsaved, sameDocContent } from './doc-equal'

const chip = (text: string) => toChip(parsePrompt(text)[0])

describe('未保存怎么算', () => {
  it.each([newBlankDoc, blankDoc])('没存过：只有新建时的内容不算改动，添加 tag 后算（%s）', (makeBlank) => {
    const d = makeBlank()
    d.meta = { ...d.meta, createdAt: 1, docId: 'd_test' }
    expect(isUnsaved(d, undefined)).toBe(false)
    d.base.prompt[0].chips.push(chip('1girl'))
    expect(hasChips(d)).toBe(true)
    expect(isUnsaved(d, undefined)).toBe(true)
  })

  it.each([newBlankDoc, blankDoc, () => emptyDoc(t('common.untitled'), newDocSettings())])('只添加了参考图也算改动（%s）', (makeBlank) => {
    const d = makeBlank()
    expect(isUnsaved(d, undefined)).toBe(false)
    d.settings.baseImage = { image: 'test-image', width: 64, height: 64 }
    expect(isUnsaved(d, undefined)).toBe(true)
  })

  it('fills new setting defaults into the stored blank baseline of an untouched document', () => {
    const d = newBlankDoc()
    // Simulate a draft written before `effort` existed: neither copy has the key.
    delete (d.settings as Partial<typeof d.settings>).effort
    delete (d.meta.blankSettings as Partial<typeof d.settings>).effort
    expect(isUnsaved(normalizeDoc(d), undefined)).toBe(false)
  })

  it('按新文档的默认参数比较，只改步数也算改动', () => {
    const previous = usePrefs.getState().docDefaults
    const settings = newBlankDoc().settings
    settings.gen = { ...settings.gen, steps: 18 }
    try {
      usePrefs.setState({ docDefaults: settings })
      const d = newBlankDoc()
      expect(isUnsaved(d, undefined)).toBe(false)
      d.settings.gen.steps += 1
      expect(isUnsaved(d, undefined)).toBe(true)
    } finally {
      usePrefs.setState({ docDefaults: previous })
    }
  })

  it('存过：按内容比，键的顺序、undefined 和没有这个键不算改动；createdAt / forkedFrom / docId 不算内容', () => {
    const saved = blankDoc('雨夜')
    saved.base.prompt[0].chips.push(chip('1girl'))
    const cur = structuredClone(saved)
    cur.meta = { title: '雨夜', createdAt: 1, docId: 'd_other', forkedFrom: { docId: 'x', version: 3 } }
    const s0 = cur.base.prompt[0]
    cur.base.prompt[0] = { chips: s0.chips, muted: s0.muted, color: s0.color, name: s0.name, id: s0.id, note: undefined }
    expect(sameDocContent(cur, saved)).toBe(true)
    expect(isUnsaved(cur, saved)).toBe(false)
  })

  it('改了 tag、权重、标题、设置都算', () => {
    const saved = blankDoc('雨夜')
    const a = structuredClone(saved)
    a.base.uc[0].chips.push(chip('lowres'))
    expect(isUnsaved(a, saved)).toBe(true)
    const b = structuredClone(saved)
    b.meta.title = '雨夜 2'
    expect(isUnsaved(b, saved)).toBe(true)
    const c = structuredClone(saved)
    c.settings.gen.steps += 1
    expect(isUnsaved(c, saved)).toBe(true)
  })

  it('存过的清空了 tag 也算未保存（和存的那份不一样）', () => {
    const saved = blankDoc('雨夜')
    saved.base.prompt[0].chips.push(chip('1girl'))
    const cur = structuredClone(saved)
    cur.base.prompt[0].chips = []
    expect(isUnsaved(cur, saved)).toBe(true)
  })
})

describe('新建的空白文档', () => {
  it('一个空的「新区块」、负面一个「负面」、没有角色', () => {
    const d = newBlankDoc()
    expect(hasChips(d)).toBe(false)
    expect(d.base.prompt.map((s) => s.name)).toEqual(['新区块'])
    expect(d.base.uc.map((s) => s.name)).toEqual(['负面'])
    expect(d.characters).toHaveLength(0)
  })
})
