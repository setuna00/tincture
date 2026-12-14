// Server mode (Docker): stores write whole snapshots, so two devices writing the same library overwrite each other.
// One page at a time holds the lease. Library writes carry its token (x-pe-lease); any other token gets 409 LEASE_LOST.
// A page that opens later can take over: the holder is asked to yield (finish its generation and pending writes, then
// release), and only then is a new token granted. A holder whose stream is gone is replaced at once, after a short
// grace for a reconnecting stream; a holder that never answers is replaced after `yieldMs`.
import { randomUUID } from 'node:crypto'

export const LEASE_HEADER = 'x-pe-lease'

export const LEASE_TIMES = {
  /** A granted token counts as held until its page opens the event stream. */
  reserveMs: 10_000,
  /** Longest wait for a connected holder to yield: generation (120 s timeout) + 30 s of writes + slack. */
  yieldMs: 5 * 60_000,
  /** A dropped stream that was not released may be a network blip; EventSource reconnects within a few seconds. */
  graceMs: 10_000,
  /** A reloading page can ask again before the server notices its old stream closed. */
  resumeWaitMs: 2_000,
  pingMs: 15_000,
}

export interface LeaseConn {
  send(msg: { type: 'yield' | 'taken' | 'ready' }): void
  end(): void
}

interface Handover {
  done: Promise<void>
  resolve: () => void
  timer: ReturnType<typeof setTimeout> | null
  deadline: number
}

export class Lease {
  /** The latest granted token; writes are accepted only with this one. */
  token = ''
  private conn: LeaseConn | null = null
  private reservedUntil = 0
  /** When the holder's stream dropped without a release; 0 = released or connected. */
  private droppedAt = 0
  /** The holder said it is done (yielded or unloading): its stream closing next is not a blip. */
  private released = false
  private handover: Handover | null = null
  private claims = 0
  private waiters = new Set<() => void>()
  private times: typeof LEASE_TIMES
  private now: () => number

  constructor(times: Partial<typeof LEASE_TIMES> = {}, now = Date.now) {
    this.times = { ...LEASE_TIMES, ...times }
    this.now = now
  }

  /** A restarted server has granted nothing yet: the first page to come back with its old token keeps writing. */
  valid(token: unknown): boolean {
    if (typeof token !== 'string' || !token) return false
    if (!this.token && !this.held()) this.token = token
    return token === this.token
  }

  /** Held = another page may be using it: connected, just granted, or recently dropped without a release. */
  held(): boolean {
    return !!this.conn || this.now() < this.reservedUntil || !!this.handover
  }

  private grant(): string {
    this.kick()
    this.token = randomUUID()
    this.reservedUntil = this.now() + this.times.reserveMs
    this.droppedAt = 0
    this.released = false
    return this.token
  }

  private kick(notify = true) {
    const c = this.conn
    this.conn = null
    if (c) {
      if (notify) c.send({ type: 'taken' })
      c.end()
    }
    this.changed()
  }

  private changed() {
    for (const w of [...this.waiters]) w()
  }

  /** Bootstrap: the page's previous token (same tab, after a reload) resumes; otherwise a free lease is granted. null = held. */
  async open(token?: string): Promise<string | null> {
    if (token && this.valid(token)) {
      // A reload asks before the server sees the old stream close; a duplicated tab keeps its stream open.
      if (this.conn) await this.until(() => !this.conn, this.times.resumeWaitMs)
      if (this.conn || this.handover || token !== this.token) return null
      this.reservedUntil = this.now() + this.times.reserveMs
      this.droppedAt = 0
      this.released = false
      return token
    }
    if (this.held() || this.inGrace()) return null
    return this.grant()
  }

  private inGrace() {
    return !this.conn && this.droppedAt > 0 && this.now() - this.droppedAt < this.times.graceMs
  }

  /** Take over: wait for the holder to yield, then grant. null = a later claim won. */
  async claim(): Promise<string | null> {
    const mine = ++this.claims
    if (!this.handover && (this.conn || this.inGrace())) this.startHandover()
    if (this.handover) await this.handover.done
    if (mine !== this.claims) return null
    return this.grant()
  }

  private startHandover() {
    let resolve!: () => void
    const done = new Promise<void>((r) => (resolve = r))
    const h: Handover = { done, resolve: () => {}, timer: null, deadline: this.now() + this.times.yieldMs }
    h.resolve = () => {
      if (h.timer) clearTimeout(h.timer)
      if (this.handover === h) this.handover = null
      resolve()
    }
    this.handover = h
    if (this.conn) {
      this.conn.send({ type: 'yield' })
      this.wait(this.times.yieldMs)
    } else this.wait(this.times.graceMs - (this.now() - this.droppedAt))
  }

  /** (Re)arm the handover timer, never past its deadline. */
  private wait(ms: number) {
    const h = this.handover
    if (!h) return
    if (h.timer) clearTimeout(h.timer)
    h.timer = setTimeout(h.resolve, Math.max(0, Math.min(ms, h.deadline - this.now())))
  }

  /** The holder's event stream. false = the token is not current; the stream is told and closed. */
  attach(token: unknown, conn: LeaseConn): boolean {
    if (!this.valid(token)) {
      conn.send({ type: 'taken' })
      conn.end()
      return false
    }
    // An EventSource reconnect can arrive before the old stream's close.
    const old = this.conn
    this.conn = conn
    old?.end()
    this.reservedUntil = 0
    this.droppedAt = 0
    this.released = false
    conn.send({ type: 'ready' })
    if (this.handover) {
      conn.send({ type: 'yield' })
      this.wait(this.times.yieldMs)
    }
    this.changed()
    return true
  }

  detach(conn: LeaseConn) {
    if (this.conn !== conn) return
    this.conn = null
    this.droppedAt = this.released ? 0 : this.now()
    if (this.released) this.handover?.resolve()
    // Give a mid-handover holder the grace period to reconnect and finish yielding.
    if (this.handover) this.wait(this.times.graceMs)
    this.changed()
  }

  /** The holder finished yielding, or its page is unloading. The token stays valid until the next grant. */
  release(token: unknown): boolean {
    if (!this.valid(token)) return false
    this.released = true
    this.droppedAt = 0
    this.reservedUntil = 0
    this.handover?.resolve()
    this.changed()
    return true
  }

  private until(ok: () => boolean, ms: number) {
    return new Promise<void>((done) => {
      const finish = () => {
        clearTimeout(timer)
        this.waiters.delete(check)
        done()
      }
      const check = () => ok() && finish()
      const timer = setTimeout(finish, ms)
      this.waiters.add(check)
    })
  }

  /** Shutdown: streams end without "taken", so pages reconnect to the next server process and keep their lease. */
  close() {
    this.handover?.resolve()
    this.kick(false)
  }
}
