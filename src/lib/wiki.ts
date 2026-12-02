import { assetStore } from '@/store/storage'
import { wikiLead } from './wiki-zh'
import { limiter, RequestError } from './danbooru-api'

export { wikiLead }

export type WikiResult = { paras: string[] } | { missing: true }
interface Cached {
  at: number
  paras?: string[]
}

const TTL = 90 * 24 * 3600 * 1000
const KEY = (name: string) => `wiki:${name}`
const title = (name: string) => name.trim().replace(/ /g, '_')

export const wikiPageUrl = (name: string) => `https://danbooru.donmai.us/wiki_pages/${encodeURIComponent(title(name))}`
const apiUrl = (name: string) => `${wikiPageUrl(name)}.json`

const mem = new Map<string, WikiResult>()
export const peekWiki = (name: string) => mem.get(name)

const inflight = new Map<string, Promise<WikiResult>>()

export function getWiki(name: string): Promise<WikiResult> {
  const hit = mem.get(name)
  if (hit) return Promise.resolve(hit)
  const pending = inflight.get(name)
  if (pending) return pending
  const p = (async () => {
    try {
      const c = await assetStore.get<Cached>(KEY(name))
      if (c && Date.now() - c.at < TTL) return c.paras ? { paras: c.paras } : { missing: true as const }
    } catch {
    }
    const j = await limiter.request<{ body?: string; is_deleted?: boolean }>(apiUrl(name), { priority: 0, failFast: true }).catch((e) => {
      if (e instanceof RequestError && e.status === 404) return null
      throw e
    })
    const paras = j?.body && !j.is_deleted ? wikiLead(j.body) : []
    const out: WikiResult = paras.length ? { paras } : { missing: true }
    assetStore.set(KEY(name), { at: Date.now(), ...('paras' in out ? { paras: out.paras } : {}) } satisfies Cached).catch(() => undefined)
    return out
  })()
    .then((r) => {
      mem.set(name, r)
      return r
    })
    .finally(() => inflight.delete(name))
  inflight.set(name, p)
  return p
}
