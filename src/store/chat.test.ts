import { expect, it, vi } from 'vitest'
import * as aiApi from '@/lib/ai-api'
import { AI_DOC_SCHEMA_ID } from '@/lib/ai-doc'
import * as docCheck from '@/lib/doc-check'
import { useAi } from './ai'
import { applyCard, currentConv, loadChats, sendAction, sendChat, setChatDraft, undoCard, useChat } from './chat'
import { docIdOf } from './doc'
import { getDocStore, useTabs } from './tabs'

it('cancels a spelling check when its tab changes and lets the new tab send', async () => {
  useAi.getState().saveService({ id: 'test', preset: 'custom', url: '', model: 'test', key: '' })
  let resume!: () => void
  const wait = new Promise<void>((resolve) => { resume = resolve })
  const similar = vi.spyOn(docCheck, 'withSimilar').mockImplementationOnce(async (check) => { await wait; return check })
  const ask = vi.spyOn(aiApi, 'askAi').mockResolvedValue(undefined)
  const tabs = useTabs.getState()
  const before = useChat.getState().byDoc
  const pending = sendAction('spelling')
  const b = tabs.forkTab()
  try {
    resume()
    await pending
    expect(similar).toHaveBeenCalledOnce()
    expect(ask).not.toHaveBeenCalled()
    expect(useChat.getState().byDoc).toBe(before)
    await sendAction('conflicts')
    expect(ask).toHaveBeenCalledOnce()
  } finally {
    tabs.activate(tabs.activeId)
    tabs.closeTab(b)
    ask.mockRestore()
    similar.mockRestore()
  }
})

it('应用问 AI 卡片时保留发送后改的参考图、张数和 chip ID', async () => {
  const tabId = useTabs.getState().activeId
  const store = getDocStore(tabId)
  const editor = store.getState()
  const docId = docIdOf(editor.doc, tabId)
  const section = editor.doc.base.prompt[0].id
  editor.setSectionText(section, 'sky, smile')
  const reply = { $schema: AI_DOC_SCHEMA_ID, prompt: [{ id: section, tags: ['sky', 'grin'] }] }
  useAi.getState().saveService({ id: 'test', preset: 'custom', url: '', model: 'test', key: '' })
  vi.spyOn(aiApi, 'askAi').mockImplementationOnce(async (_, emit) => {
    emit({ type: 'delta', text: JSON.stringify(reply) })
    emit({ type: 'done', reason: 'stop' })
  })

  setChatDraft(docId, '把 smile 换成 grin')
  sendChat(docId)
  const ref = { image: 'new-reference', width: 832, height: 1216 }
  editor.updateSettings({ baseImage: ref })
  editor.updateGen({ nSamples: 4 })
  editor.setSectionText(section, '')
  editor.setSectionText(section, 'sky, smile')
  const before = store.getState().doc
  await vi.waitFor(() => expect(useChat.getState().sending).toBeNull())
  const ai = currentConv(useChat.getState(), docId)?.msgs.find((m) => m.role === 'ai')
  expect(ai?.alts[0].card?.status).toBe('none')
  applyCard(ai!.id)

  const after = store.getState().doc
  expect(after.base.prompt[0].chips.map((c) => c.text)).toEqual(['sky', 'grin'])
  expect(after.base.prompt[0].chips[0].id).toBe(before.base.prompt[0].chips[0].id)
  expect(after.settings).toMatchObject({ baseImage: ref, gen: { nSamples: 4 } })
  editor.setTitle('temporary')
  editor.setTitle(after.meta.title)
  undoCard(ai!.id)
  expect(store.getState().doc).toEqual(after)
  const current = currentConv(useChat.getState(), docId)?.msgs.find((m) => m.role === 'ai')
  expect(current?.alts[0].card?.status).toBe('applied')
  store.temporal.getState().undo(2)
  undoCard(ai!.id)
  expect(store.getState().doc).toEqual(before)
})

it('按文档保存草稿，切换和重新读取都保留原文', async () => {
  const tabs = useTabs.getState()
  const activeDoc = () => {
    const tabId = useTabs.getState().activeId
    return docIdOf(getDocStore(tabId).getState().doc, tabId)
  }
  const a = activeDoc()
  setChatDraft(a, '文档 A 的要求')
  const tabB = tabs.forkTab()
  const b = activeDoc()
  expect(useChat.getState().drafts[b]?.text ?? '').toBe('')
  setChatDraft(b, '文档 B 的要求')
  sendChat(a)
  expect(useChat.getState().drafts[a]?.text).toBe('文档 A 的要求')
  await Promise.all([loadChats(a), loadChats(b)])
  useChat.setState({ drafts: {}, byDoc: {} })
  await Promise.all([loadChats(a), loadChats(b)])
  expect(useChat.getState().drafts[activeDoc()]?.text).toBe('文档 B 的要求')
  expect(currentConv(useChat.getState(), b)).toBeNull()
  tabs.activate(tabs.activeId)
  expect(useChat.getState().drafts[activeDoc()]?.text).toBe('文档 A 的要求')
  tabs.closeTab(tabB)
})
