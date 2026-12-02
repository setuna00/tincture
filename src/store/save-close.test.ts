import { beforeEach, describe, expect, it, vi } from 'vitest'
import { closeConfirm, useConfirm } from './confirm'
import { useLibrary } from './library'
import { newBlankDoc } from './new-doc'
import { usePrefs } from './prefs'
import { requestCloseAllTabs, requestCloseTab } from './save-close'
import { safeStorage } from './storage'
import { flushDocWrites, getDocStore, isTabUnsaved, useTabs } from './tabs'

function openDoc(title?: string) {
  const tabs = useTabs.getState()
  const id = tabs.newTab()
  tabs.openInTab(id, newBlankDoc(title))
  return id
}

describe('关闭全部', () => {
  beforeEach(() => {
    const start = useTabs.getState().newTab()
    useTabs.setState({ order: [start], activeId: start, starts: [start], links: {} })
    useLibrary.setState({ docs: [], recent: [] })
  })

  it('存过的按标签页顺序记一条指向（改了的改动丢掉），跳过空文档，一次切到新标签页并清理写盘', () => {
    const saved = openDoc('雨夜')
    const changed = openDoc('晨雾')
    const blank = openDoc()
    const { saveTab, closeAll } = useTabs.getState()
    saveTab(saved)
    saveTab(changed)
    const { links, order } = useTabs.getState()
    const store = getDocStore(changed)
    store.getState().setTitle('晨雾（改）')
    const draft = store.getState().doc
    for (const id of order) expect(safeStorage.getItem(`pe:doc:${id}`)).not.toBeNull()

    const onChange = vi.fn()
    const unsubscribe = useTabs.subscribe(onChange)
    closeAll()
    unsubscribe()
    const { activeId } = useTabs.getState()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect([saved, changed, blank]).not.toContain(activeId)
    expect(useTabs.getState()).toMatchObject({ order: [activeId], starts: [activeId] })
    expect(useTabs.getState().links).toEqual({})
    const recent = useLibrary.getState().recent
    expect(recent).toMatchObject([{ savedId: links[changed] }, { savedId: links[saved] }])
    expect(recent.every((r) => !r.doc)).toBe(true)
    expect(draft.meta.title).toBe('晨雾（改）')
    expect(useLibrary.getState().docs.find((d) => d.id === links[changed])!.title).toBe('晨雾')
    store.getState().setTitle('关闭后的改动')
    flushDocWrites()
    for (const id of order) expect(safeStorage.getItem(`pe:doc:${id}`)).toBeNull()
  })

  it('没有未保存文档时直接关闭，保留已有的新标签页', async () => {
    openDoc()
    const start = useTabs.getState().newTab()
    const closing = requestCloseAllTabs()
    expect(useConfirm.getState().ask).toBeNull()
    await closing
    expect(useTabs.getState()).toMatchObject({ order: [start], activeId: start, starts: [start] })
  })

  it('keeps the original defaults across reload and prompts only for real edits', async () => {
    const previous = usePrefs.getState().docDefaults
    try {
      const blank = openDoc()
      const edited = openDoc()
      const defaults = structuredClone(getDocStore(blank).getState().doc.settings)
      defaults.gen.steps += 1
      getDocStore(edited).getState().updateGen({ steps: defaults.gen.steps })
      usePrefs.setState({ docDefaults: defaults })
      for (const id of [blank, edited]) {
        flushDocWrites()
        const persisted = JSON.parse(safeStorage.getItem(`pe:doc:${id}`)!)
        useTabs.getState().openInTab(id, persisted)
      }
      expect(isTabUnsaved(blank)).toBe(false)
      expect(isTabUnsaved(edited)).toBe(true)
      const closing = requestCloseAllTabs()
      expect(useConfirm.getState().ask?.title).toContain(getDocStore(edited).getState().doc.meta.title)
      closeConfirm('discard')
      await closing
      expect(useLibrary.getState().recent).toHaveLength(0)
    } finally {
      usePrefs.setState({ docDefaults: previous })
    }
  })

  it('多份未保存时按份数确认，取消保留全部标签页，全部保存处理重名', async () => {
    const first = openDoc('雨夜')
    const second = openDoc('雨夜')
    const start = useTabs.getState().newTab()
    const cancelled = requestCloseAllTabs()
    expect(useConfirm.getState().ask).toMatchObject({
      kind: 'save', title: '保存对 2 份文档的更改？', body: '不保存将丢弃这些更改', action: '全部保存',
    })
    closeConfirm('cancel')
    await cancelled
    expect(useTabs.getState().order).toEqual([first, second, start])
    expect(useLibrary.getState()).toMatchObject({ docs: [], recent: [] })

    const saved = requestCloseAllTabs()
    closeConfirm('ok')
    await saved
    expect(useLibrary.getState().docs.map((d) => d.title).sort()).toEqual(['雨夜', '雨夜 2'])
    expect(useTabs.getState()).toMatchObject({ order: [start], activeId: start, starts: [start] })
  })

  it('只有一份未保存时按标题确认，不保存 = 丢弃，不进最近关闭', async () => {
    openDoc()
    openDoc('雨夜')
    const closing = requestCloseAllTabs()
    expect(useConfirm.getState().ask).toMatchObject({ title: '保存对「雨夜」的更改？', body: '不保存将丢弃此文档', action: '保存' })
    closeConfirm('discard')
    await closing
    expect(useLibrary.getState()).toMatchObject({ docs: [], recent: [] })
    const { activeId } = useTabs.getState()
    expect(useTabs.getState()).toMatchObject({ order: [activeId], starts: [activeId] })
  })

  it('等待全部保存期间新增的改动也保存，已关闭的文档不会重新创建', async () => {
    const removed = openDoc('雨夜')
    openDoc('晨雾')
    const closing = requestCloseAllTabs()
    useTabs.getState().closeTab(removed)
    openDoc('海岸')
    closeConfirm('ok')
    await closing
    expect(useLibrary.getState().docs.map((d) => d.title).sort()).toEqual(['晨雾', '海岸'])
    expect(safeStorage.getItem(`pe:doc:${removed}`)).toBeNull()
  })
})

describe('关闭单个', () => {
  beforeEach(() => useLibrary.setState({ docs: [], recent: [] }))

  it('确认框灰字：没存过的「不保存将丢弃此文档」，存过又改了的「不保存将丢弃本次更改」', async () => {
    const fresh = openDoc('雨夜')
    let closing = requestCloseTab(fresh)
    expect(useConfirm.getState().ask).toMatchObject({ title: '保存对「雨夜」的更改？', body: '不保存将丢弃此文档' })
    closeConfirm('cancel')
    await closing
    useTabs.getState().saveTab(fresh)
    getDocStore(fresh).getState().setTitle('雨夜（改）')
    closing = requestCloseTab(fresh)
    expect(useConfirm.getState().ask).toMatchObject({ title: '保存对「雨夜（改）」的更改？', body: '不保存将丢弃本次更改' })
    closeConfirm('discard')
    await closing
    expect(useTabs.getState().order).not.toContain(fresh)
    expect(useLibrary.getState().docs.map((d) => d.title)).toEqual(['雨夜'])
  })
})
