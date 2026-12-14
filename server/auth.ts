// Server mode login: one password for the owner, a signed session cookie, and a rate limit on login attempts.
// The signing key mixes a random secret kept in the app folder with the password, so changing the password
// (or deleting the secret file) invalidates every cookie already issued. Cookies are stateless: logging out clears
// the cookie in this browser only.
import rateLimit from '@fastify/rate-limit'
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { SESSION_COOKIE, writeAtomic } from './config.ts'

const SECRET_FILE = 'session-secret'
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/
export const SESSION_DAYS = 30
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000
/** Attempts per client address and window, successful ones included: a correct guess must not bypass the limit. */
export const LOGIN_LIMIT = { max: 10, timeWindow: 15 * 60 * 1000 }

/** The secret persists in the app folder so cookies survive restarts. */
export function readSessionSecret(appDir: string): Buffer {
  const file = path.join(appDir, SECRET_FILE)
  try {
    const text = readFileSync(file, 'utf8').trim()
    if (SECRET_RE.test(text)) return Buffer.from(text, 'base64url')
  } catch {
  }
  const secret = randomBytes(32)
  writeAtomic(file, `${secret.toString('base64url')}\n`)
  return secret
}

/** Comparing fixed-length digests keeps timingSafeEqual from leaking the password length. */
export function samePassword(given: unknown, password: string): boolean {
  if (typeof given !== 'string') return false
  const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest()
  return timingSafeEqual(digest(given), digest(password))
}

/** Cookie value `<expiry ms>.<HMAC>`; the HMAC key is derived from the stored secret and the password. */
export class SessionSigner {
  private key: Buffer
  constructor(secret: Buffer, password: string) {
    this.key = createHmac('sha256', secret).update(password, 'utf8').digest()
  }
  private sig(exp: number) {
    return createHmac('sha256', this.key).update(`pe-session.v1.${exp}`).digest('base64url')
  }
  issue(now = Date.now()): string {
    const exp = now + SESSION_MS
    return `${exp}.${this.sig(exp)}`
  }
  verify(value: string | undefined, now = Date.now()): boolean {
    const m = /^(\d{1,15})\.([A-Za-z0-9_-]{43})$/.exec(value ?? '')
    if (!m) return false
    const exp = Number(m[1])
    if (exp <= now) return false
    const a = Buffer.from(m[2])
    const b = Buffer.from(this.sig(exp))
    return a.length === b.length && timingSafeEqual(a, b)
  }
}

export function readCookie(req: FastifyRequest, name: string): string | undefined {
  const raw = req.headers.cookie
  if (!raw) return undefined
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) {
      try {
        return decodeURIComponent(v.join('='))
      } catch {
        return undefined
      }
    }
  }
  return undefined
}

/** Secure only over HTTPS: either TLS seen by Fastify (trustProxy) or a page served from an https origin through a proxy. */
const isHttps = (req: FastifyRequest) => req.protocol === 'https' || /^https:/i.test(req.headers.origin ?? '')

const cookieHeader = (req: FastifyRequest, value: string, maxAge: number) =>
  `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${isHttps(req) ? '; Secure' : ''}`

/** Registers /auth/login and /auth/logout; returns the check the /api hook uses. */
export async function registerAuth(app: FastifyInstance, opts: { appDir: string; password: string }) {
  const signer = new SessionSigner(readSessionSecret(opts.appDir), opts.password)
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, ctx) => Object.assign(new Error(`Too many login attempts, retry in ${ctx.after}`), { statusCode: ctx.statusCode, code: 'RATE_LIMITED' }),
  })

  app.post<{ Body: { password?: unknown } }>('/auth/login', { bodyLimit: 16 * 1024, config: { rateLimit: LOGIN_LIMIT } }, async (req, reply) => {
    reply.header('cache-control', 'no-store')
    if (!samePassword(req.body?.password, opts.password)) return reply.code(401).send({ message: 'Wrong password', code: 'BAD_PASSWORD' })
    return reply.header('set-cookie', cookieHeader(req, signer.issue(), SESSION_MS / 1000)).code(204).send()
  })

  app.post('/auth/logout', async (req, reply) => reply.header('cache-control', 'no-store').header('set-cookie', cookieHeader(req, '', 0)).code(204).send())

  return { ok: (req: FastifyRequest) => signer.verify(readCookie(req, SESSION_COOKIE)) }
}
