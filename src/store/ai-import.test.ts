import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AiPlan } from '@/lib/ai-doc'
import { reviewAgentPlan, settleAgent, useAiImport } from './ai-import'

vi.mock('./tabs', () => ({ getDocStore: () => null, useTabs: { getState: () => ({ activeId: 'tab' }) } }))
const plan = { changes: [], skipped: [] } as unknown as AiPlan
beforeEach(() => {
  vi.useFakeTimers()
  useAiImport.setState({ open: false, preview: null, error: null })
})
afterEach(() => vi.useRealTimers())

it('closes an unanswered agent review when its time is up', async () => {
  const r = reviewAgentPlan('tab', plan, '', 1000)
  expect(useAiImport.getState().open).toBe(true)
  vi.advanceTimersByTime(1000)
  await expect(r).resolves.toBe('timeout')
  expect(useAiImport.getState().open).toBe(false)
})

it('keeps the user answer and a newer review untouched by an old timer', async () => {
  const answered = reviewAgentPlan('tab', plan, '', 1000)
  settleAgent({ applied: ['a'] })
  await expect(answered).resolves.toEqual({ applied: ['a'] })

  const first = reviewAgentPlan('tab', plan, '', 1000)
  vi.advanceTimersByTime(500)
  const second = reviewAgentPlan('tab', plan, '', 1000)
  await expect(first).resolves.toBe('replaced')
  vi.advanceTimersByTime(600)
  expect(useAiImport.getState().open).toBe(true)
  vi.advanceTimersByTime(400)
  await expect(second).resolves.toBe('timeout')
})
