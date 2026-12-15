import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defaultSettings } from './doc'

const shown = new Set<string>()
vi.mock('sonner', () => ({
  toast: {
    error: vi.fn((_: string, o: { id: string }) => shown.add(o.id)),
    dismiss: vi.fn((id: string) => shown.delete(id)),
    getToasts: () => [...shown].map((id) => ({ id })),
  },
}))
const { toast } = await import('sonner')
const { isLibraryKey, notStored, safeStorage, STORAGE_KEY_LOCATIONS } = await import('./storage')

it('registers a storage location for every pe: key literal under src', () => {
  const root = resolve('src')
  const missing = new Set<string>()
  for (const file of globSync('**/*.{ts,tsx,js,jsx,mts,mjs,cts,cjs,json}', { cwd: root })) {
    const source = readFileSync(resolve(root, file), 'utf8')
    for (const [, , key] of source.matchAll(/(['"`])(pe:[^'"\s`]+)\1/g)) {
      if (!STORAGE_KEY_LOCATIONS.has(key) && !(key.startsWith('pe:doc:') && isLibraryKey(key))) missing.add(`${file}: ${key}`)
    }
  }
  expect([...missing]).toEqual([])
})

function fakeLocalStorage(cap: number) {
  const data = new Map<string, string>()
  const used = () => [...data].reduce((n, [k, v]) => n + k.length + v.length, 0)
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      if (used() - (data.has(k) ? k.length + data.get(k)!.length : 0) + k.length + v.length > cap) throw new DOMException('full', 'QuotaExceededError')
      data.set(k, v)
    },
    removeItem: (k: string) => void data.delete(k),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  shown.clear()
})

describe('存储空间满了', () => {
  it('写不进去：报错一次（不重复弹），读到的是新的；腾出地方后补写，提示消失', () => {
    const ls = fakeLocalStorage(100)
    vi.stubGlobal('localStorage', ls)
    safeStorage.setItem('a', 'x'.repeat(50))
    safeStorage.setItem('b', 'y'.repeat(50))
    safeStorage.setItem('b', 'z'.repeat(50))
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(notStored('b')).toBe(true)
    expect(ls.data.has('b')).toBe(false)
    expect(safeStorage.getItem('b')).toBe('z'.repeat(50))

    safeStorage.removeItem('a')
    expect(ls.data.get('b')).toBe('z'.repeat(50))
    expect(notStored('b')).toBe(false)
    expect(toast.dismiss).toHaveBeenCalledWith('storage-full')
    vi.unstubAllGlobals()
  })

  it('同一个键后来写进去了（内容变小）：提示消失', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage(100))
    safeStorage.setItem('lib', 'x'.repeat(200))
    expect(notStored('lib')).toBe(true)
    safeStorage.setItem('lib', 'x'.repeat(10))
    expect(notStored('lib')).toBe(false)
    expect(toast.dismiss).toHaveBeenCalledWith('storage-full')
    vi.unstubAllGlobals()
  })

  it('提示被关掉了，再写不进去时重新出来', () => {
    vi.stubGlobal('localStorage', fakeLocalStorage(10))
    safeStorage.setItem('k', 'x'.repeat(50))
    shown.clear()
    safeStorage.setItem('k', 'y'.repeat(50))
    expect(toast.error).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it('localStorage 不可用（不是空间满）：照旧退回内存，不报错', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
      removeItem: () => {},
    })
    safeStorage.setItem('m', '1')
    expect(safeStorage.getItem('m')).toBe('1')
    expect(toast.error).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('library write queues', () => {
  const request = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
  const urls = () => request.mock.calls.map(([url]) => url)
  let storage: typeof import('./storage')
  const doc = { base: { prompt: [], uc: [] }, characters: [], settings: defaultSettings(), meta: { title: 'Test', createdAt: 1 } }
  const image = { id: 'img1', tabId: 'doc1', batch: 'batch', index: 0, createdAt: 1, seed: 1, width: 1, height: 1, model: '', mime: 'image/png', size: 1, doc }

  function holdNextRequest() {
    let finish!: (response: Response) => void
    request.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve }))
    return (response: Response) => finish(response)
  }

  beforeEach(async () => {
    vi.resetModules()
    vi.useFakeTimers()
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', new EventTarget())
    vi.stubGlobal('localStorage', fakeLocalStorage(1_000_000))
    request.mockReset().mockResolvedValueOnce(Response.json({ libraryId: 'old', dir: 'old', kv: {}, empty: false }))
    request.mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', request)
    storage = await import('./storage')
    await storage.startStorage()
    request.mockClear()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([204, 423])('locks only dispatched purges and releases them after HTTP %i', async (status) => {
    const respond = holdNextRequest()
    const busy = vi.fn()
    const deleted = vi.fn()
    const trash = new Set([image.id, 'later'])
    storage.imageStore.purge([image, { ...image, id: 'later' }], (id) => trash.has(id), deleted, busy)
    expect(busy.mock.calls).toEqual([[image.id, true]])
    trash.delete('later')
    respond(new Response(null, { status }))
    await vi.advanceTimersByTimeAsync(0)
    expect(busy.mock.calls).toEqual([[image.id, true], [image.id, false]])
    expect(deleted).toHaveBeenCalledTimes(status === 204 ? 1 : 0)
    expect(urls()).toEqual(['/api/images/img1?purge=1'])
  })

  it('returns false at the deadline and true once a retried write is acknowledged', async () => {
    request.mockImplementation(() => Promise.resolve(new Response(null, { status: 500 })))
    storage.safeStorage.setItem('pe:tabs', 'edited')
    const timedOut = storage.settleWrites(50)
    await vi.advanceTimersByTimeAsync(50)
    expect(await timedOut).toBe(false)
    request.mockResolvedValue(new Response(null, { status: 204 }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await storage.settleWrites(0)).toBe(true)
    expect(urls()).toEqual(['/api/kv', '/api/kv'])
  })

  it('switches only after the image upload is acknowledged and holds later writes through reload', async () => {
    const uploaded = holdNextRequest()
    await storage.imageStore.put(image, new Blob(['x']))
    request.mockResolvedValueOnce(Response.json({ dir: 'new' }))
    const switching = storage.changeLibraryDir('new')
    await vi.advanceTimersByTimeAsync(1000)
    expect(urls()).toEqual(['/api/images'])
    uploaded(new Response(null, { status: 204 }))
    await vi.advanceTimersByTimeAsync(20)
    expect(await switching).toEqual({ dir: 'new' })
    storage.safeStorage.setItem('pe:tabs', 'late')
    storage.chatStore.put({ id: 'chat', docId: 'doc', updatedAt: 1 })
    window.dispatchEvent(new Event('pagehide'))
    await vi.advanceTimersByTimeAsync(3000)
    expect(urls()).toEqual(['/api/images', '/api/library'])
  })

  it.each(['kv', 'image'])('keeps the old library when the %s request never returns', async (kind) => {
    holdNextRequest()
    if (kind === 'kv') storage.safeStorage.setItem('pe:tabs', 'edited')
    else await storage.imageStore.put(image, new Blob(['x']))
    const switching = storage.changeLibraryDir('new')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await switching).toEqual({ error: '仍有内容正在写入图库文件夹，请稍后再试' })
    expect(urls()).toEqual([kind === 'kv' ? '/api/kv' : '/api/images'])
    expect(storage.libraryDir()).toBe('old')
  })

  it('sends queued changes to the old library after a switch fails', async () => {
    const respond = holdNextRequest()
    const switching = storage.changeLibraryDir('new')
    await vi.advanceTimersByTimeAsync(0)
    storage.safeStorage.setItem('pe:tabs', 'late edit')
    storage.chatStore.put({ id: 'chat', docId: 'doc', updatedAt: 1 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(urls()).toEqual(['/api/library'])
    respond(Response.json({ code: 'LIBRARY_LOCKED' }, { status: 409 }))
    expect(await switching).toEqual({ error: '图库文件夹已被另一个窗口使用' })
    await vi.advanceTimersByTimeAsync(300)
    expect(urls()).toEqual(['/api/library', '/api/chats', '/api/kv'])
    for (const [, init] of request.mock.calls) expect(new Headers(init?.headers).get('x-pe-library')).toBe('old')
    expect(JSON.parse(String(request.mock.calls[2][1]?.body)).set).toEqual({ 'pe:tabs': 'late edit' })
  })

  it('preserves newer oversized edits in the unload journal after an older PUT succeeds', async () => {
    const saved = holdNextRequest()
    storage.safeStorage.setItem('pe:tabs', 'before')
    storage.safeStorage.setItem('pe:prefs', 'same')
    await vi.advanceTimersByTimeAsync(300)
    const large = 'x'.repeat(65_536)
    storage.safeStorage.setItem('pe:tabs', large)
    storage.safeStorage.setItem('pe:prefs', 'intermediate')
    storage.safeStorage.setItem('pe:prefs', 'same')
    window.dispatchEvent(new Event('pagehide'))
    saved(new Response(null, { status: 204 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(urls()).toEqual(['/api/kv'])
    expect(JSON.parse(localStorage.getItem('pe:unsent')!)).toEqual({ libraryId: 'old', batch: [['pe:tabs', large]] })
  })

  it('requeues the newest unload edit on pageshow if the original PUT fails', async () => {
    const respond = holdNextRequest()
    storage.safeStorage.setItem('pe:tabs', 'before')
    await vi.advanceTimersByTimeAsync(300)
    const large = 'x'.repeat(65_536)
    storage.safeStorage.setItem('pe:tabs', large)
    window.dispatchEvent(new Event('pagehide'))
    respond(new Response(null, { status: 500 }))
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    await vi.advanceTimersByTimeAsync(300)
    expect(urls()).toEqual(['/api/kv', '/api/kv'])
    expect(JSON.parse(String(request.mock.calls[1][1]?.body)).set).toEqual({ 'pe:tabs': large })
    expect(localStorage.getItem('pe:unsent')).toBeNull()
  })

  it('shows one toast per rejected category and processes the next operation', async () => {
    request.mockImplementation((url) => Promise.resolve(new Response(null, { status: url.endsWith('last') ? 204 : 413 })))
    storage.chatStore.put({ id: 'first', docId: 'doc', updatedAt: 1 })
    storage.chatStore.put({ id: 'second', docId: 'doc', updatedAt: 2 })
    await storage.imageStore.put(image, new Blob(['x']))
    await storage.assetStore.set('tpl-img:first', new Blob(['x']))
    await storage.versionStore.put({ id: 'v1', docId: 'doc', n: 1, kind: 'gen', createdAt: 1, snapshot: doc })
    await storage.assetStore.set('tpl-img:last', new Blob(['x']))
    await vi.advanceTimersByTimeAsync(0)
    expect(urls()).toEqual(['/api/chats', '/api/chats', '/api/images', '/api/assets/tpl-img%3Afirst', '/api/versions', '/api/assets/tpl-img%3Alast'])
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      ['无法保存对话更改', { id: 'library-write-rejected-chat' }],
      ['无法保存图片更改', { id: 'library-write-rejected-image' }],
      ['无法保存配图更改', { id: 'library-write-rejected-asset' }],
      ['无法保存版本更改', { id: 'library-write-rejected-version' }],
    ])
    expect(await storage.settleWrites(0)).toBe(true)
  })
})
