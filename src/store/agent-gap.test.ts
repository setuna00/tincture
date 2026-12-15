import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import * as naiApi from '@/lib/nai-api'
import * as thumbs from '@/lib/thumb-core'
import type { GenResult } from './gen'
import { useNai } from './nai'
import { blankDoc } from './sample'

const generate = vi.fn<() => Promise<GenResult>>(async () => { throw new Error('mock generation reached') })
const gen = createStore(() => ({ running: null as { tabId: string } | null, closing: false, generate }))
const agent = { on: true, gen: 'direct' }
const confirm = vi.fn(async () => 'cancel')
vi.mock('@/components/gen/gen-request', () => ({ askAgentGenerate: confirm, dropAgentGenerate: vi.fn() }))
vi.mock('./gen-footer', () => ({ genButtonShown: async () => true }))
vi.mock('./gen', () => ({ useGen: gen, genBlocked: () => null, imageBlob: async () => new Blob() }))
vi.mock('./ai', () => ({ useAi: { getState: () => ({ agent }) } }))
vi.mock('./tabs', () => ({
  useTabs: { getState: () => ({ order: ['tab'], starts: [], activeId: 'tab', activate: vi.fn() }) },
  getDocStore: () => ({ getState: () => ({ doc: { meta: { title: 'Test' } } }) }),
}))
const { AGENT_GEN, runAgentTool, useAgentConn } = await import('./agent')
const call = () => runAgentTool('generate', { tab: 'tab' })

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01'))
  agent.gen = 'direct'
  generate.mockClear()
  useAgentConn.setState({ state: 'ready', client: 'test', lastCall: null })
  gen.setState({ running: { tabId: 'tab' } })
  await vi.advanceTimersByTimeAsync(2000)
  gen.setState({ running: null })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('waits only the remaining gap after running clears, including a delayed MCP call', async () => {
  const elapsed = 1200
  await vi.advanceTimersByTimeAsync(elapsed)
  const result = expect(call()).rejects.toThrow('mock generation reached')
  await vi.advanceTimersByTimeAsync(AGENT_GEN.gapMs - elapsed - 1)
  expect(generate).not.toHaveBeenCalled()
  await expect(call()).rejects.toThrow('waiting out the gap')
  await vi.advanceTimersByTimeAsync(1)
  expect(generate).toHaveBeenCalledTimes(1)
  await result
})

it('can generate immediately when the entire gap has already elapsed', async () => {
  await vi.advanceTimersByTimeAsync(AGENT_GEN.gapMs)
  await expect(call()).rejects.toThrow('mock generation reached')
  expect(generate).toHaveBeenCalledTimes(1)
})

it.each(['error', 'timeout', 'stale before', 'switch', 'switch back', 'same'])('reports spending only for verified balances on the same account (%s)', async (mode) => {
  const account = naiApi.parseSubscription({ trainingStepsLeft: 100 })
  useNai.setState({ token: 'test', account: mode === 'stale before' ? { status: 'error', error: 'network', account } : { status: 'ok', account } })
  const read = vi.spyOn(naiApi, 'fetchSubscription')
  if (mode === 'error') read.mockRejectedValue(new Error('offline'))
  else if (mode === 'timeout') read.mockImplementation(() => new Promise(() => {}))
  else read.mockResolvedValue({ ...account, anlas: 80 })
  const shrink = vi.spyOn(thumbs, 'shrinkJpeg').mockResolvedValue(new Blob())
  generate.mockImplementationOnce(async () => {
    if (mode.startsWith('switch')) useNai.setState({ token: 'second' })
    if (mode === 'switch back') useNai.setState({ token: 'test' })
    void useNai.getState().refresh()
    return { images: [{ id: 'image', tabId: 'tab', batch: 'b', index: 0, createdAt: 1, seed: 1, width: 64, height: 64, model: 'v5-full', mime: 'image/png', size: 1, doc: blankDoc() }] }
  })
  try {
    await vi.advanceTimersByTimeAsync(AGENT_GEN.gapMs)
    const pending = call()
    await vi.advanceTimersByTimeAsync(10_000)
    const reply = await pending
    if (typeof reply === 'string') throw new Error('Expected a generation reply')
    expect(JSON.parse(reply.text)).toMatchObject({ anlas_spent: mode === 'same' ? 20 : null, anlas_left: mode === 'same' || mode === 'stale before' ? 80 : null })
    expect(read).toHaveBeenCalledOnce()
  } finally {
    read.mockRestore()
    shrink.mockRestore()
    useNai.setState({ token: '', account: { status: 'none' } })
  }
})

it('asks for confirmation at the boundary and reports the time waited by this call', async () => {
  agent.gen = 'confirm'
  vi.stubGlobal('location', { hash: '' })
  await vi.advanceTimersByTimeAsync(AGENT_GEN.gapMs - 900)
  const pending = call()
  await vi.advanceTimersByTimeAsync(899)
  expect(confirm).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(confirm).toHaveBeenCalledOnce()
  expect(JSON.parse(String(await pending))).toMatchObject({ waited_seconds: 0.9, generated: 0 })
  expect(generate).not.toHaveBeenCalled()
})

it('rejects a waiting agent when a manual generation starts, even if it finishes within the gap', async () => {
  const result = expect(call()).rejects.toThrow('started while Tincture was waiting')
  await vi.advanceTimersByTimeAsync(1)
  gen.setState({ running: { tabId: 'tab' } })
  gen.setState({ running: null })
  await result
  await vi.advanceTimersByTimeAsync(AGENT_GEN.gapMs)
  expect(generate).not.toHaveBeenCalled()
})
