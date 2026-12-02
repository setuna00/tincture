import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast as sonner } from 'sonner'
import { parsePrompt, toChip } from '@/lib/nai'
import type { Doc } from '@/types'
import { recentViews, useLibrary } from './library'
import { blankDoc } from './sample'
import { newBlankDoc } from './new-doc'
import { safeStorage } from './storage'
import { flushDocWrites, forkDoc, getDocStore, useTabs } from './tabs'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }))
const toast = vi.mocked(sonner)
const undoLastToast = () => (toast.mock.calls.at(-1)![1] as unknown as { action: { onClick: () => void } }).action.onClick()

const key = (id: string) => `pe:doc:${id}`
const storedTitle = (id: string) => (JSON.parse(safeStorage.getItem(key(id)) ?? 'null') as { meta: { title: string } } | null)?.meta.title

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('文档写进 pe:doc（改动后 250ms）', () => {
  it('平时：250ms 后写', () => {
    const id = useTabs.getState().forkTab()
    getDocStore(id).getState().setTitle('雨夜')
    expect(storedTitle(id)).not.toBe('雨夜')
    vi.advanceTimersByTime(250)
    expect(storedTitle(id)).toBe('雨夜')
  })

  it('改完 250ms 内关掉 tab：不再写回（不留孤儿键）', () => {
    const id = useTabs.getState().forkTab()
    getDocStore(id).getState().setTitle('改了')
    useTabs.getState().closeTab(id)
    vi.advanceTimersByTime(1000)
    expect(safeStorage.getItem(key(id))).toBeNull()
  })

  it('关掉 tab 以后它的 store 又改了（导入提示里点「撤销」）：不写回', () => {
    const id = useTabs.getState().forkTab()
    const store = getDocStore(id)
    useTabs.getState().closeTab(id)
    store.getState().setTitle('撤销')
    vi.advanceTimersByTime(1000)
    expect(safeStorage.getItem(key(id))).toBeNull()
  })

  it('关页面 / 刷新（pagehide）：没到 250ms 的改动立刻写掉', () => {
    const a = useTabs.getState().forkTab()
    const b = useTabs.getState().forkTab()
    getDocStore(a).getState().setTitle('最后一下 A')
    getDocStore(b).getState().setTitle('最后一下 B')
    flushDocWrites()
    expect(storedTitle(a)).toBe('最后一下 A')
    expect(storedTitle(b)).toBe('最后一下 B')
  })
})

describe('文档 id：历史跟着文档走', () => {
  it('老存档没有 docId：开着的 tab 补成 tab id；fork 给新的、记 forkedFrom', () => {
    const old = blankDoc('老文档')
    safeStorage.setItem(key('t_legacy'), JSON.stringify(old))
    const doc = getDocStore('t_legacy').getState().doc
    expect(doc.meta.docId).toBe('t_legacy')
    useTabs.setState((s) => ({ order: [...s.order, 't_legacy'] }))
    const f = useTabs.getState().forkTab('t_legacy')
    const fd = getDocStore(f).getState().doc
    expect(fd.meta.docId).not.toBe('t_legacy')
    expect(fd.meta.forkedFrom).toMatchObject({ docId: 't_legacy', title: '老文档' })
  })

  it('老的 forkedFrom 是 tab id（字符串）→ { docId }', () => {
    const old = blankDoc('老 fork') as Doc
    ;(old.meta as unknown as { forkedFrom: string }).forkedFrom = 't_parent'
    safeStorage.setItem(key('t_oldfork'), JSON.stringify(old))
    expect(getDocStore('t_oldfork').getState().doc.meta.forkedFrom).toEqual({ docId: 't_parent' })
  })

  it('新建的给新 docId；同一个 docId 已经开着时后打开的换新 docId、记 forkedFrom', () => {
    const tabs = useTabs.getState()
    const a = tabs.newTab()
    tabs.openInTab(a, blankDoc('雨夜'))
    const docId = getDocStore(a).getState().doc.meta.docId!
    expect(docId).toMatch(/^d_/)
    const b = useTabs.getState().newTab()
    useTabs.getState().openInTab(b, structuredClone(getDocStore(a).getState().doc))
    const bd = getDocStore(b).getState().doc
    expect(bd.meta.docId).not.toBe(docId)
    expect(bd.meta.forkedFrom).toMatchObject({ docId, title: '雨夜' })
  })

  it('存过关掉再从我的文档打开：同一个 docId；整份换掉（从图片导入到当前文档）docId 不变', () => {
    const tabs = useTabs.getState()
    const a = tabs.newTab()
    const doc = blankDoc('关了再开')
    doc.base.prompt[0].chips.push(toChip(parsePrompt('1girl')[0]))
    tabs.openInTab(a, doc)
    const docId = getDocStore(a).getState().doc.meta.docId
    useTabs.getState().saveTab(a)
    const saved = useLibrary.getState().docs.find((d) => d.id === useTabs.getState().links[a])!
    useTabs.getState().closeTab(a)
    expect(saved.doc.meta.docId).toBe(docId)
    const b = useTabs.getState().newTab()
    useTabs.getState().openInTab(b, structuredClone(saved.doc), saved.id)
    expect(getDocStore(b).getState().doc.meta.docId).toBe(docId)
    getDocStore(b).getState().replaceDoc(blankDoc('导入的'))
    expect(getDocStore(b).getState().doc.meta).toMatchObject({ title: '导入的', docId })
  })
})

describe('我的文档「创建副本」', () => {
  it('在当前新标签页打开一份 ⑂ 副本：新 docId、forkedFrom 指向原文档，未保存，原文档不变', () => {
    const doc = blankDoc('雨夜')
    doc.base.prompt[0].chips.push(toChip(parsePrompt('1girl')[0]))
    const saved = useLibrary.getState().saveDoc(doc)
    const before = structuredClone(useLibrary.getState().docs.find((d) => d.id === saved.id))
    const t = useTabs.getState().newTab()
    useTabs.getState().openInTab(t, forkDoc(saved.doc, saved.id))
    const s = useTabs.getState()
    const copy = getDocStore(t).getState().doc
    expect(s.activeId).toBe(t)
    expect(s.starts).not.toContain(t)
    expect(s.links[t]).toBeUndefined()
    expect(copy.meta.title).toBe('雨夜 ⑂')
    expect(copy.meta.docId).toMatch(/^d_/)
    expect(copy.meta.docId).not.toBe(saved.doc.meta.docId ?? saved.id)
    expect(copy.meta.forkedFrom).toMatchObject({ docId: saved.doc.meta.docId ?? saved.id, title: '雨夜' })
    expect(copy.base.prompt[0].chips.map((c) => c.text)).toEqual(['1girl'])
    expect(useLibrary.getState().docs.find((d) => d.id === saved.id)).toEqual(before)
  })
})

describe('最近关闭：只指向我的文档那份；不保存 = 丢弃，toast 撤销放回', () => {
  const docWith = (title: string, tags = '1girl') => {
    const doc = blankDoc(title)
    for (const p of parsePrompt(tags)) doc.base.prompt[0].chips.push(toChip(p))
    return doc
  }
  const openDoc = (doc: Doc) => {
    const t = useTabs.getState().newTab()
    useTabs.getState().openInTab(t, doc)
    return t
  }
  const recent = () => useLibrary.getState().recent
  beforeEach(() => useLibrary.setState({ recent: [], docs: [] }))

  it('存过关掉 → 一条只指向的（不存内容）；从我的文档那份打开 → 这一条消失', () => {
    const t = openDoc(docWith('雨夜'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]
    useTabs.getState().closeTab(t)
    expect(recent()).toHaveLength(1)
    expect(recent()[0]).toMatchObject({ savedId })
    expect(recent()[0].doc).toBeUndefined()
    const saved = useLibrary.getState().docs.find((d) => d.id === savedId)!
    const b = useTabs.getState().newTab()
    useTabs.getState().openInTab(b, structuredClone(saved.doc), saved.id)
    expect(recent()).toHaveLength(0)
    expect(useTabs.getState().links[b]).toBe(savedId)
  })

  it('改了再存、再关 → 同一份只剩一条；空的、从没存过的不进', () => {
    const t = openDoc(docWith('雨夜'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]
    useTabs.getState().closeTab(t)
    const saved = useLibrary.getState().docs.find((d) => d.id === savedId)!
    const b = useTabs.getState().newTab()
    useTabs.getState().openInTab(b, structuredClone(saved.doc), saved.id)
    getDocStore(b).getState().setTitle('雨夜 2')
    useTabs.getState().saveTab(b)
    useTabs.getState().closeTab(b)
    expect(recent().filter((r) => r.savedId === savedId)).toHaveLength(1)
    useTabs.getState().closeTab(openDoc(newBlankDoc()))
    expect(recent()).toHaveLength(1)
  })

  it('从没存过的不保存关掉：不进最近关闭；存过又改了的：只记一条指向我的文档那份，改动丢掉', () => {
    const a = openDoc(docWith('没存过'))
    useTabs.getState().closeTab(a)
    expect(recent()).toHaveLength(0)
    const t = openDoc(docWith('雨夜'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]!
    getDocStore(t).getState().setTitle('雨夜（改）')
    useTabs.getState().closeTab(t)
    expect(recent()).toHaveLength(1)
    expect(recent()[0]).toMatchObject({ savedId })
    expect(recent()[0].doc).toBeUndefined()
    expect(useLibrary.getState().docs.find((d) => d.id === savedId)!.title).toBe('雨夜')
  })

  it('撤销：放回原位置（同一个 tab id、docId、我的文档的对应），切过去；指向那份的最近关闭移走', () => {
    toast.mockClear()
    openDoc(docWith('甲'))
    const t = openDoc(docWith('乙'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]!
    getDocStore(t).getState().setTitle('乙（改）')
    openDoc(docWith('丙'))
    const before = useTabs.getState().order
    const docId = getDocStore(t).getState().doc.meta.docId
    useTabs.getState().closeTab(t)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast.mock.calls[0][0]).toBe('已丢弃对「乙（改）」的更改')
    undoLastToast()
    const s = useTabs.getState()
    expect(s.order).toEqual(before)
    expect(s.activeId).toBe(t)
    expect(s.links[t]).toBe(savedId)
    expect(getDocStore(t).getState().doc.meta).toMatchObject({ title: '乙（改）', docId })
    expect(recent()).toHaveLength(0)
  })

  it('关掉最后一个 tab 再撤销：放回来，关的时候补上的空白新标签页拿掉', () => {
    useTabs.setState({ order: [], starts: [], links: {} })
    const t = openDoc(docWith('最后一个'))
    useTabs.setState({ order: [t], starts: [], activeId: t })
    toast.mockClear()
    useTabs.getState().closeTab(t)
    expect(useTabs.getState().starts).toHaveLength(1)
    undoLastToast()
    expect(useTabs.getState()).toMatchObject({ order: [t], starts: [], activeId: t })
  })

  it('关闭全部：丢掉的一条 toast「已丢弃对 N 份文档的更改」，撤销放回丢掉的那几份；没改动的存过的不放回', () => {
    useTabs.setState({ order: [], starts: [], links: {} })
    const a = openDoc(docWith('甲'))
    const b = openDoc(docWith('乙'))
    useTabs.getState().saveTab(b)
    const c = openDoc(docWith('丙'))
    useTabs.setState({ order: [a, b, c], starts: [], activeId: a })
    toast.mockClear()
    useTabs.getState().closeAll()
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast.mock.calls[0][0]).toBe('已丢弃对 2 份文档的更改')
    expect(recent()).toHaveLength(1)
    undoLastToast()
    expect(useTabs.getState().order).toEqual([a, c])
    expect(useTabs.getState().starts).toEqual([])
  })

  it('最近关闭里已有的旧副本（没保存的）照旧留着', () => {
    useLibrary.getState().pushRecent('旧副本', docWith('旧副本'))
    useTabs.getState().closeTab(openDoc(docWith('没存过')))
    const t = openDoc(docWith('存过'))
    useTabs.getState().saveTab(t)
    useTabs.getState().closeTab(t)
    expect(recent().map((r) => r.doc?.meta.title ?? 'link')).toEqual(['link', '旧副本'])
  })

  it('旧副本不因去重被删；记没保存的那条时删掉指向同一份的只指向条目', () => {
    const t = openDoc(docWith('雨夜'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]!
    useLibrary.getState().pushRecent('雨夜（改）', docWith('雨夜（改）'), savedId)
    expect(recent()).toHaveLength(1)
    expect(recent()[0].doc?.meta.title).toBe('雨夜（改）')
    useLibrary.getState().linkRecent(savedId)
    expect(recent()).toHaveLength(2)
    expect(recent()[1].doc?.meta.title).toBe('雨夜（改）')
    useLibrary.getState().pushRecent('雨夜（又改）', docWith('雨夜（又改）'), savedId)
    expect(recent()).toHaveLength(2)
    expect(recent().every((r) => r.doc)).toBe(true)
  })

  it('上限 20：满了按先后挤掉最早的一条（指向条目、旧副本都一样），新加的那条不挤、不弹 toast', () => {
    const lib = useLibrary.getState()
    for (let i = 0; i < 20; i++) lib.pushRecent(`旧副本 ${i}`, docWith(`旧副本 ${i}`))
    expect(recent()).toHaveLength(20)
    const t = openDoc(docWith('存过'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]!
    toast.mockClear()
    useTabs.getState().closeTab(t)
    expect(recent()).toHaveLength(20)
    expect(recent()[0].savedId).toBe(savedId)
    expect(recent()[0].doc).toBeUndefined()
    expect(recent().map((r) => r.doc?.meta.title).slice(1)).toEqual(Array.from({ length: 19 }, (_, i) => `旧副本 ${19 - i}`))
    expect(toast).not.toHaveBeenCalled()
    // A later entry pushes the oldest out, whether link or copy.
    lib.linkRecent('dt-other')
    for (let i = 0; i < 19; i++) lib.pushRecent(`新副本 ${i}`, docWith(`新副本 ${i}`))
    expect(recent()).toHaveLength(20)
    expect(recent().some((r) => r.savedId === savedId)).toBe(false)
    expect(recent().at(-1)?.savedId).toBe('dt-other')
  })

  it('同一份我的文档的指向条目只留一条；不满 20 条什么都不挤', () => {
    const lib = useLibrary.getState()
    lib.linkRecent('dt-a')
    for (let i = 0; i < 5; i++) lib.pushRecent(`副本 ${i}`, docWith(`副本 ${i}`))
    lib.linkRecent('dt-a')
    expect(recent()).toHaveLength(6)
    expect(recent().filter((r) => r.savedId === 'dt-a')).toHaveLength(1)
    expect(recent()[0].savedId).toBe('dt-a')
  })

  it('卡片用我的文档那份现在的内容；那份删了不显示；● 只给有改动又接着那份的', () => {
    const t = openDoc(docWith('雨夜'))
    useTabs.getState().saveTab(t)
    const savedId = useTabs.getState().links[t]!
    useTabs.getState().closeTab(t)
    useLibrary.getState().renameDoc(savedId, '雨夜（改名）')
    useLibrary.getState().pushRecent('没存过', docWith('没存过'))
    const saved = useLibrary.getState().docs.find((d) => d.id === savedId)!
    useLibrary.getState().pushRecent('雨夜', saved.doc, savedId)
    let views = recentViews(recent(), useLibrary.getState().docs)
    expect(views.map((v) => [v.title, v.unsaved])).toEqual([['雨夜', false], ['没存过', false]])
    useLibrary.getState().removeRecent(recent()[0].id)
    useLibrary.getState().linkRecent(savedId)
    useLibrary.getState().pushRecent('雨夜（未存）', docWith('雨夜', '1girl, rain'), savedId)
    views = recentViews(recent(), useLibrary.getState().docs)
    expect(views.map((v) => [v.title, v.unsaved])).toEqual([['雨夜（未存）', true], ['没存过', false]])
    useLibrary.getState().removeRecent(recent()[0].id)
    useLibrary.getState().linkRecent(savedId)
    views = recentViews(recent(), useLibrary.getState().docs)
    expect(views[0]).toMatchObject({ title: '雨夜（改名）', saved: { id: savedId } })
    useLibrary.getState().removeDoc(savedId)
    expect(recentViews(recent(), useLibrary.getState().docs).map((v) => v.title)).toEqual(['没存过'])
  })
})

describe('文档不能重名：保存撞名加序号、fork 避开已有的', () => {
  const openDoc = (title: string) => {
    const t = useTabs.getState().newTab()
    useTabs.getState().openInTab(t, blankDoc(title))
    return t
  }
  beforeEach(() => useLibrary.setState({ recent: [], docs: [] }))

  it('保存时标题和我的文档里别的撞了：存成「X 2」，tab 标题跟着改；再存自己不算撞', () => {
    const a = openDoc('樱花下的师徒')
    expect(useTabs.getState().saveTab(a)).toEqual({ first: true })
    const b = openDoc('樱花下的师徒')
    expect(useTabs.getState().saveTab(b)).toEqual({ first: true, renamed: '樱花下的师徒 2' })
    expect(getDocStore(b).getState().doc.meta.title).toBe('樱花下的师徒 2')
    expect(useLibrary.getState().docs.map((d) => d.title).sort()).toEqual(['樱花下的师徒', '樱花下的师徒 2'])
    expect(useTabs.getState().saveTab(a)).toEqual({ first: false })
  })

  it('forkTitle：取最小的空号，避开我的文档和已打开的 tab', async () => {
    const { forkTitle } = await import('./tabs')
    expect(forkTitle('雨夜', [])).toBe('雨夜 ⑂')
    expect(forkTitle('雨夜', ['雨夜 ⑂'])).toBe('雨夜 ⑂2')
    expect(forkTitle('雨夜 ⑂', ['雨夜 ⑂', '雨夜 ⑂2'])).toBe('雨夜 ⑂3')
    expect(forkTitle('雨夜 ⑂3', [])).toBe('雨夜 ⑂')
  })

  it('同一份 fork 两次：第二份是「X ⑂2」', () => {
    const a = openDoc('晨雾')
    const f1 = useTabs.getState().forkTab(a)
    const f2 = useTabs.getState().forkTab(a)
    expect(getDocStore(f1).getState().doc.meta.title).toBe('晨雾 ⑂')
    expect(getDocStore(f2).getState().doc.meta.title).toBe('晨雾 ⑂2')
  })
})
