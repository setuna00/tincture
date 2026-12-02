import { afterEach, expect, it } from 'vitest'
import { setLang } from '@/i18n'
import { AI_ERROR_TEXT, AI_PRESETS } from '@/store/ai'
import { notAiReply } from '@/store/ai-import'
import { newBlankDoc } from '@/store/new-doc'
import { CHAT_ACTIONS, formatTokens } from './ai-chat'
import { aiAnalysisAsk, aiAskMessages, aiFileName, planReply, planTitle, pickedSummary, AI_DOC_SCHEMA_ID } from './ai-doc'
import { exampleLists } from './lists'

afterEach(() => setLang('zh'))

it('reads actions, analysis requests, services and errors in the current language', async () => {
  expect(CHAT_ACTIONS.map((a) => a.name)).toEqual(['核对写法', '去重', '查冲突'])
  expect(aiAnalysisAsk()).toBe('请附带分析。')
  await setLang('en')
  expect(CHAT_ACTIONS.map((a) => a.name)).toEqual(['Check spelling', 'Deduplicate', 'Find conflicts'])
  expect(aiAnalysisAsk()).toBe('Please include an analysis.')
  expect(AI_PRESETS.find((p) => p.id === 'siliconflow')?.name).toBe('SiliconFlow')
  expect(AI_ERROR_TEXT.blocked).toBe('Rejected by the AI service (content moderation)')
  expect(notAiReply()).not.toMatch(/\p{Script=Han}/u)
  expect(formatTokens(12300)).toBe('About 12.3k tokens')
  expect(aiFileName('')).toBe('Untitled.json')
})

it('translates only app instructions while preserving user rules and requests', async () => {
  await setLang('en')
  const m = aiAskMessages(newBlankDoc(), {}, { rules: ['不要修改画师'], request: '加上星空', analysis: true })
  expect(m.system).toContain('不要修改画师')
  expect(m.user).toContain('加上星空\n\nPlease include an analysis.')
})

it('localizes change summaries and plural counts without rewriting AI content', async () => {
  await setLang('en')
  const d = newBlankDoc()
  const p = planReply(d, { $schema: AI_DOC_SCHEMA_ID, comment: '保留 AI 原话', prompt: [{ tags: ['sunset'] }] })
  expect(p.comment).toBe('保留 AI 原话')
  expect(p.changes[0].title).toBe('New block')
  expect(p.changes[0].line).not.toMatch(/\p{Script=Han}/u)
  expect(planTitle(p)).toBe('AI made 1 change')
  expect(pickedSummary(p, new Set(p.changes.map((c) => c.key)))).toBe('1 positive block')
})

it('creates example list names in the current language and preserves existing lists', async () => {
  const saved = exampleLists()[0]
  await setLang('en')
  expect(saved.name).toBe('樱花场景')
  expect(JSON.stringify(exampleLists())).not.toMatch(/\p{Script=Han}/u)
})
