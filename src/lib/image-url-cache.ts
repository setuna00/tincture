import { useLayoutEffect, useReducer } from 'react'

export const IMAGE_CACHE_LIMIT = 64

interface Entry {
  users: number
  url: string | null
  pending?: Promise<string | null>
}

export class ImageUrlCache {
  private entries = new Map<string, Entry>()
  private load: (key: string) => Promise<string | null>

  constructor(load: (key: string) => Promise<string | null>) {
    this.load = load
  }

  peek(key: string) {
    return this.entries.get(key)?.url ?? null
  }

  acquire(key: string) {
    const hit = this.entries.get(key)
    const entry: Entry = hit ?? { users: 0, url: null }
    this.entries.delete(key)
    this.entries.set(key, entry)
    entry.users++
    if (!entry.pending && !entry.url) {
      entry.pending = this.load(key).catch(() => null).then((url) => {
        entry.url = url
        delete entry.pending
        if (!url && !entry.users) this.entries.delete(key)
        this.trim()
        return url
      })
    }
    this.trim()
    return {
      ready: entry.pending ?? Promise.resolve(entry.url),
      release: () => {
        entry.users--
        if (!entry.users && !entry.url && !entry.pending) this.entries.delete(key)
        this.trim()
      },
    }
  }

  private trim() {
    if (this.entries.size <= IMAGE_CACHE_LIMIT) return
    for (const [key, entry] of this.entries) {
      if (entry.users || !entry.url) continue
      URL.revokeObjectURL(entry.url)
      this.entries.delete(key)
      if (this.entries.size <= IMAGE_CACHE_LIMIT) break
    }
  }
}

export function useCachedImageUrl(cache: ImageUrlCache, key: string | undefined) {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  useLayoutEffect(() => {
    if (!key) return
    const image = cache.acquire(key)
    let live = true
    void image.ready.then(() => { if (live) refresh() })
    return () => {
      live = false
      image.release()
    }
  }, [cache, key])
  return key ? cache.peek(key) : null
}
