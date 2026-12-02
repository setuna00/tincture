import { describe, expect, it } from 'vitest'
import { parsePrompt, toChip } from '@/lib/nai'
import type { Doc } from '@/types'
import { createDocStore } from './doc'
import { useLibrary } from './library'
import { blankDoc, sampleDoc } from './sample'
import { safeStorage } from './storage'
import { getDocStore, isTabUnsaved, useTabs } from './tabs'

describe('文档格式迁移：角色名', () => {
  it('新文档手动命名为「角色 42」，保存并重开后保留', () => {
    const store = createDocStore(blankDoc())
    const character = store.getState().addCharacter('other')!
    store.getState().updateCharacter(character, { name: '角色 42' })
    const saved = useLibrary.getState().saveDoc(store.getState().doc)
    const tabs = useTabs.getState()
    const tab = tabs.newTab()
    tabs.openInTab(tab, saved.doc, saved.id)
    expect(getDocStore(tab).getState().doc.characters[0].name).toBe('角色 42')
    expect(isTabUnsaved(tab)).toBe(false)
  })

  it('旧存档里没有性别字段的「角色 N」打开时清掉，再次命名后重开能保留', () => {
    const old = sampleDoc()
    old.characters[0].name = '角色 42'
    delete (old.characters[0] as Partial<Doc['characters'][number]>).gender
    old.characters[1].name = '角色 7'
    const tabs = useTabs.getState()
    const first = tabs.newTab()
    tabs.openInTab(first, old)
    const store = getDocStore(first)
    expect(store.getState().doc.characters.map((c) => c.name)).toEqual(['', '角色 7', old.characters[2].name])
    store.getState().updateCharacter(old.characters[0].id, { name: '角色 42' })
    const saved = useLibrary.getState().saveDoc(store.getState().doc)
    const tab = tabs.newTab()
    tabs.openInTab(tab, saved.doc, saved.id)
    expect(getDocStore(tab).getState().doc.characters[0].name).toBe('角色 42')
  })
})

describe('library v10 → v11：我的文档、最近关闭补默认值', () => {
  it('老的「我的文档」缺后来加的设置（settings.nsfw）：打开不算未保存', async () => {
    const old = blankDoc('雨夜')
    old.base.prompt[0].chips.push(toChip(parsePrompt('1girl')[0]))
    delete (old.settings as Partial<Doc['settings']>).nsfw
    const state = {
      docs: [{ id: 'dt-old', title: '雨夜', doc: old, createdAt: 1, savedAt: 1 }],
      recent: [{ id: 'r-old', title: '雨夜', doc: old, closedAt: 1, savedId: 'dt-old' }],
    }
    safeStorage.setItem('pe:library', JSON.stringify({ state, version: 10 }))
    await useLibrary.persist.rehydrate()

    const lib = useLibrary.getState()
    expect(lib.docs[0].doc.settings.nsfw).toBe(false)
    expect(lib.recent[0].doc!.settings.nsfw).toBe(false)

    const tabs = useTabs.getState()
    const tab = tabs.newTab()
    tabs.openInTab(tab, structuredClone(lib.docs[0].doc), 'dt-old')
    expect(isTabUnsaved(tab)).toBe(false)
  })
})

describe('library v12 → v13：文档 id', () => {
  it('被开着的 tab 链着的那份用那个 tab 的 docId（老 tab = tab id）；别的、最近关闭给新的', async () => {
    const a = blankDoc('开着的')
    const b = blankDoc('没开的')
    safeStorage.setItem('pe:tabs', JSON.stringify({ state: { order: ['t_open'], activeId: 't_open', starts: [], links: { t_open: 'dt-a' } }, version: 0 }))
    safeStorage.setItem('pe:doc:t_open', JSON.stringify(a))
    const state = {
      docs: [
        { id: 'dt-a', title: '开着的', doc: a, createdAt: 1, savedAt: 1 },
        { id: 'dt-b', title: '没开的', doc: b, createdAt: 1, savedAt: 1 },
      ],
      recent: [{ id: 'r-1', title: '没开的', doc: b, closedAt: 1, savedId: 'dt-b' }],
    }
    safeStorage.setItem('pe:library', JSON.stringify({ state, version: 12 }))
    await useLibrary.persist.rehydrate()
    const lib = useLibrary.getState()
    expect(lib.docs[0].doc.meta.docId).toBe('t_open')
    expect(lib.docs[1].doc.meta.docId).toMatch(/^d_/)
    expect(lib.recent[0].doc!.meta.docId).toMatch(/^d_/)
    expect(lib.recent[0].doc!.meta.docId).not.toBe(lib.docs[1].doc.meta.docId)
  })
})
