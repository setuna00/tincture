import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useNai } from './nai'

const opus = { active: true, tier: 3, trainingStepsLeft: { fixedTrainingStepsLeft: 2340, purchasedTrainingSteps: 0 } }
const old = { status: 'ok', account: { tier: 3, active: true, anlas: 100 } } as const

beforeEach(() => {
  useNai.setState({ token: 'pst-old', account: old as never })
})
afterEach(() => vi.unstubAllGlobals())

it('keeps the old token when NAI rejects the new one', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ statusCode: 401, message: 'Unauthorized' }, { status: 401 })))
  expect(await useNai.getState().replaceToken('pst-wrong')).toBe('unauthorized')
  expect(useNai.getState().token).toBe('pst-old')
  expect(useNai.getState().account).toEqual(old)
})

it('replaces the token and account once NAI accepts the new one', async () => {
  const fetch = vi.fn(async () => Response.json(opus))
  vi.stubGlobal('fetch', fetch)
  expect(await useNai.getState().replaceToken('  pst-new  ')).toBe('ok')
  expect(fetch.mock.calls[0]).toMatchObject([expect.stringContaining('/user/subscription'), { headers: { Authorization: 'Bearer pst-new' } }])
  expect(useNai.getState().token).toBe('pst-new')
  expect(useNai.getState().account).toMatchObject({ status: 'ok', account: { tier: 3, anlas: 2340 } })
})

it('keeps the old token and reports a network error when NAI cannot be reached', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  expect(await useNai.getState().replaceToken('pst-offline')).toBe('network')
  expect(useNai.getState().token).toBe('pst-old')
})

it('leaves the token alone when the caller no longer wants the checked one', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(opus)))
  expect(await useNai.getState().replaceToken('pst-new', () => false)).toBe('stale')
  expect(useNai.getState().token).toBe('pst-old')
})
