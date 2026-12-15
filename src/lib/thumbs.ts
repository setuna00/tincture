import { useLayoutEffect, useState } from 'react'
import { assetStore, imageStore } from '@/store/storage'
import ThumbWorker from './thumb.worker?worker&inline'
import { makeThumb } from './thumb-core'

export const thumbKey = (id: string) => `thumb:${id}`

const urls = new Map<string, string>()
const shown = new Set<string>()
// Only idle URLs count towards the budget. Mounted tiles and prefetchers pin theirs.
export const IDLE_THUMB_LIMIT = 128
const idle = new Set<string>()

function evict(id: string) {
  const u = urls.get(id)
  if (u) URL.revokeObjectURL(u)
  urls.delete(id)
  shown.delete(id)
  idle.delete(id)
}

let trimQueued = false
function retainIdle(id: string) {
  if (!urls.has(id)) return
  idle.add(id)
  // React releases outgoing tiles before subscribing incoming ones in the same commit.
  if (idle.size <= IDLE_THUMB_LIMIT || trimQueued) return
  trimQueued = true
  queueMicrotask(() => {
    trimQueued = false
    for (const key of idle) {
      if (idle.size <= IDLE_THUMB_LIMIT) break
      evict(key)
    }
  })
}
const inflight = new Map<string, Promise<string | null | 'skip'>>()
const wanted = new Map<string, number>()

export const thumbUrl = (id: string) => urls.get(id)
export const wasShown = (id: string) => shown.has(id)
export const markShown = (id: string) => { if (urls.has(id)) shown.add(id) }

let worker: Worker | null = null
let broken = false
let seq = 0
const jobs = new Map<number, (r?: { blob?: Blob; error?: string }) => void>()

function workerFailed() {
  broken = true
  worker?.terminate()
  worker = null
  for (const finish of jobs.values()) finish()
  jobs.clear()
}

function shrink(blob: Blob): Promise<Blob> {
  if (!broken && !worker) {
    try {
      worker = new ThumbWorker()
      worker.onerror = worker.onmessageerror = workerFailed
      worker.onmessage = (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
        jobs.get(e.data.id)?.(e.data)
        jobs.delete(e.data.id)
      }
    } catch {
      broken = true
    }
  }
  if (!worker) return makeThumb(blob)
  const id = ++seq
  return new Promise((resolve, reject) => {
    jobs.set(id, (r) => {
      if (!r) resolve(makeThumb(blob))
      else if (r.blob) resolve(r.blob)
      else reject(new Error(r.error))
    })
    try {
      worker!.postMessage({ id, blob })
    } catch {
      workerFailed()
    }
  })
}

type Job = { id: string; src: () => Promise<Blob>; done: (b: Blob | null | 'skip') => void }
const queue: Job[] = []
let running = 0
function pump() {
  while (running < 2 && queue.length) {
    const job = queue.pop()!
    if (!wanted.get(job.id)) {
      job.done('skip')
      continue
    }
    running++
    job
      .src()
      .then(shrink)
      .then(
        (b) => job.done(b),
        () => job.done(null),
      )
      .finally(() => {
        running--
        pump()
      })
  }
}

async function load(id: string, src: () => Promise<Blob>): Promise<string | null | 'skip'> {
  let small: Blob | null | undefined | 'skip'
  try {
    small = await assetStore.get<Blob>(thumbKey(id))
  } catch {
    small = undefined
  }
  if (!small) {
    small = await new Promise<Blob | null | 'skip'>((done) => {
      queue.push({ id, src, done })
      pump()
    })
    if (!small || small === 'skip') return small
    void assetStore.set(thumbKey(id), small).catch(() => {})
  }
  const u = URL.createObjectURL(small)
  urls.set(id, u)
  if (!wanted.has(id)) retainIdle(id)
  return u
}

function loadOnce(id: string, src: () => Promise<Blob>) {
  let p = inflight.get(id)
  if (!p) {
    p = load(id, src).finally(() => inflight.delete(id))
    inflight.set(id, p)
  }
  return p
}

export function wantThumb(id: string, src: () => Promise<Blob>, cb: (url: string | null) => void): () => void {
  idle.delete(id)
  wanted.set(id, (wanted.get(id) ?? 0) + 1)
  let live = true
  const hit = urls.get(id)
  const attempt = () =>
    void loadOnce(id, src).then((u) => {
      if (!live) return
      if (u === 'skip') attempt()
      else cb(u)
    })
  if (hit) cb(hit)
  else attempt()
  return () => {
    if (!live) return
    live = false
    const n = (wanted.get(id) ?? 1) - 1
    if (n > 0) wanted.set(id, n)
    else {
      wanted.delete(id)
      retainIdle(id)
    }
  }
}

/** Publish only pinned URLs. A cache hit during render can expire before React commits. */
export function useThumbUrl(id: string | undefined, cachedOnly = false) {
  const [hit, setHit] = useState<{ id: string; url: string | null }>()
  if (hit && hit.id !== id) setHit(undefined)
  useLayoutEffect(() => {
    if (!id || (cachedOnly && !urls.has(id))) return
    return wantThumb(id, () => imageStore.blob(id), (url) => setHit({ id, url }))
  }, [id, cachedOnly])
  return hit && hit.id === id && (!hit.url || urls.get(hit.id) === hit.url) ? hit.url : undefined
}

export function dropThumb(id: string) {
  evict(id)
  void assetStore.del(thumbKey(id)).catch(() => {})
}
