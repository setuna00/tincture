import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Lease, type LeaseConn } from './lease.ts'

const conn = () => {
  const c = { got: [] as string[], ended: false, send: (m: { type: string }) => void c.got.push(m.type), end: () => void (c.ended = true) }
  return c satisfies LeaseConn
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const times = { reserveMs: 1000, yieldMs: 60_000, graceMs: 5000, resumeWaitMs: 500 }

describe('lease', () => {
  it('grants the first page, holds it for the others, and checks write tokens', async () => {
    const l = new Lease(times)
    const a = await l.open()
    expect(a).toBeTruthy()
    expect(await l.open()).toBeNull()
    expect(l.valid(a)).toBe(true)
    expect(l.valid('other')).toBe(false)
    expect(l.valid(undefined)).toBe(false)
  })

  it('a grant that never opens its stream frees up after the reservation', async () => {
    const l = new Lease(times)
    await l.open()
    vi.advanceTimersByTime(1001)
    expect(await l.open()).toBeTruthy()
  })

  it('takeover: the holder is asked to yield, keeps writing until it releases, then the claimer gets a new token', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    const ca = conn()
    expect(l.attach(a, ca)).toBe(true)
    let b: string | null | undefined
    const claim = l.claim().then((t) => (b = t))
    await vi.advanceTimersByTimeAsync(0)
    expect(ca.got).toEqual(['ready', 'yield'])
    expect(b).toBeUndefined()
    // Pending writes and the last image still go through while yielding.
    expect(l.valid(a)).toBe(true)
    expect(l.release(a)).toBe(true)
    await claim
    expect(b).toBeTruthy()
    expect(b).not.toBe(a)
    expect(l.valid(a)).toBe(false)
    expect(l.valid(b)).toBe(true)
    expect(ca.got.at(-1)).toBe('taken')
    expect(ca.ended).toBe(true)
  })

  it('a holder that never answers is replaced after yieldMs', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    l.attach(a, conn())
    const claim = l.claim()
    await vi.advanceTimersByTimeAsync(59_999)
    expect(l.valid(a)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(await claim).toBeTruthy()
    expect(l.valid(a)).toBe(false)
  })

  it('a holder whose page closed (released, stream gone) is replaced at once', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    const ca = conn()
    l.attach(a, ca)
    l.release(a)
    l.detach(ca)
    expect(await l.claim()).toBeTruthy()
  })

  it('a dropped stream gets a grace period to reconnect and then yields normally', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    const c1 = conn()
    l.attach(a, c1)
    l.detach(c1)
    // A fresh page does not grab a lease whose holder may be coming back.
    expect(await l.open()).toBeNull()
    let b: string | null | undefined
    void l.claim().then((t) => (b = t))
    await vi.advanceTimersByTimeAsync(2000)
    const c2 = conn()
    expect(l.attach(a, c2)).toBe(true)
    expect(c2.got).toEqual(['ready', 'yield'])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(b).toBeUndefined()
    l.release(a)
    await vi.advanceTimersByTimeAsync(0)
    expect(b).toBeTruthy()
  })

  it('a dropped stream that does not come back is replaced when the grace ends', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    const c1 = conn()
    l.attach(a, c1)
    l.detach(c1)
    let b: string | null | undefined
    void l.claim().then((t) => (b = t))
    await vi.advanceTimersByTimeAsync(4999)
    expect(b).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(b).toBeTruthy()
    // The old page's stream reconnecting now is told it lost the lease.
    const c2 = conn()
    expect(l.attach(a, c2)).toBe(false)
    expect(c2.got).toEqual(['taken'])
    expect(c2.ended).toBe(true)
  })

  it('a reload resumes with its token once the old stream closes; a duplicated tab does not', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    const c1 = conn()
    l.attach(a, c1)
    // Reload: the new page asks before the old stream's close arrives.
    const resumed = l.open(a)
    await vi.advanceTimersByTimeAsync(100)
    l.detach(c1)
    expect(await resumed).toBe(a)
    const c2 = conn()
    l.attach(a, c2)
    // Duplicated tab: same token, the original stream stays open.
    const dup = l.open(a)
    await vi.advanceTimersByTimeAsync(500)
    expect(await dup).toBeNull()
  })

  it('of two claims during one handover, the later one wins', async () => {
    const l = new Lease(times)
    const a = (await l.open())!
    l.attach(a, conn())
    const first = l.claim()
    const second = l.claim()
    l.release(a)
    expect(await first).toBeNull()
    expect(await second).toBeTruthy()
  })

  it('after a server restart the first page back with its old token keeps writing', async () => {
    const l = new Lease(times)
    expect(l.valid('from-before')).toBe(true)
    expect(l.valid('someone-else')).toBe(false)
    const c = conn()
    expect(l.attach('from-before', c)).toBe(true)
    expect(await l.open()).toBeNull()
  })

  it('shutdown ends streams without telling pages they lost the lease', () => {
    const l = new Lease(times)
    const c = conn()
    l.attach('t', c)
    l.close()
    expect(c.ended).toBe(true)
    expect(c.got).toEqual(['ready'])
  })
})
