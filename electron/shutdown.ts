// Shutting down the built-in backend once the window is gone, so the app can quit.
import type { Server } from 'node:http'
import type { Socket } from 'node:net'

export interface Backend {
  close(): Promise<unknown>
  server: Pick<Server, 'closeIdleConnections' | 'closeAllConnections' | 'on'>
}

/** Idle connections are closed this often while the backend closes; whatever is still open after the deadline is cut. */
export const SWEEP_MS = 50
export const FORCE_MS = 10_000

/**
 * Call once the backend listens; returns its close for when the window is gone. Node's server.close() leaves two kinds of
 * connections open, and Chromium's network service keeps both until the app quits, which happens only after the close:
 * - one still sending a response at that moment (e.g. a large asset): it goes idle afterwards and then waits out
 *   keepAliveTimeout (Fastify: 72 s);
 * - one Chromium opened ahead of time and never sent a request on: Node does not count it as idle, so it waits for
 *   headersTimeout (60 s, checked every 30 s).
 * While closing, keep closing idle connections and drop the ones that never sent a byte; after FORCE_MS cut the rest
 * (nothing is left to answer: the page has already flushed its writes and /mcp calls need the page).
 */
export function backendCloser(b: Backend) {
  const open = new Set<Socket>()
  b.server.on('connection', (s: Socket) => {
    open.add(s)
    s.once('close', () => open.delete(s))
  })
  return async ({ sweepMs = SWEEP_MS, forceMs = FORCE_MS } = {}) => {
    const sweep = () => {
      b.server.closeIdleConnections()
      for (const s of open) if (s.bytesRead === 0) s.destroy()
    }
    const timer = setInterval(sweep, sweepMs)
    const force = setTimeout(() => b.server.closeAllConnections(), forceMs)
    try {
      const closed = b.close()
      sweep()
      await closed
    } catch {
      // A failed close still has to let the app quit.
    } finally {
      clearInterval(timer)
      clearTimeout(force)
    }
  }
}
