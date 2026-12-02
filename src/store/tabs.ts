import { t as tr } from '@/i18n'
import { useMemo } from 'react'
import { create, useStore } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { toast } from 'sonner'
import { isUnsaved } from '@/lib/doc-equal'
import { rebaseCharacters } from '@/lib/char-template'
import { newId } from '@/lib/nai'
import { freeName, nameKey, sameName } from '@/lib/names'
import type { Doc } from '@/types'
import { createDocStore, normalizeDoc, type DocStore } from './doc'
import { exampleLinks, useLibrary } from './library'
import { blankDoc, introDoc, sampleDoc } from './sample'
import { newDocSettings } from './prefs'
import { RELEASE, SEED_EXAMPLES } from './seed'
import { safeStorage } from './storage'
import { latestVersion } from './versions'

const registry = new Map<string, DocStore>()
const docKey = (id: string) => `pe:doc:${id}`

export function commitFocusedDraft() {
  if (typeof document === 'undefined' || !(document.activeElement instanceof HTMLElement)) return
  const element = document.activeElement
  const input = element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element : null
  const start = input?.selectionStart
  const end = input?.selectionEnd
  const direction = input?.selectionDirection
  element.blur()
  return () => {
    if (!element.isConnected) return
    element.focus({ preventScroll: true })
    if (input && start != null && end != null) input.setSelectionRange(start, end, direction ?? undefined)
  }
}

// Cancel debounced writes when closing a tab to avoid resurrecting deleted keys; flush on pagehide to preserve the final edit.
const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; write: () => void }>()

function cancelWrite(id: string) {
  clearTimeout(pending.get(id)?.timer)
  pending.delete(id)
}

export function flushDocWrites() {
  for (const p of [...pending.values()]) p.write()
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushDocWrites)

function register(id: string, raw: Doc): DocStore {
  cancelWrite(id)
  let doc = normalizeDoc(raw)
  // Legacy drafts lack their original preferences. Freeze the existing comparison at first open.
  if (!doc.meta.blankSettings) doc = { ...doc, meta: { ...doc.meta, blankSettings: newDocSettings() } }
  const characters = rebaseCharacters(doc.characters, useLibrary.getState().characterTemplates)
  if (characters !== doc.characters) doc = { ...doc, characters }
  // Use tab IDs as missing document IDs so migrated tabs retain image history keyed by tab ID.
  if (!doc.meta.docId) doc = { ...doc, meta: { ...doc.meta, docId: id } }
  const store = createDocStore(doc)
  const write = () => {
    cancelWrite(id)
    safeStorage.setItem(docKey(id), JSON.stringify(store.getState().doc))
  }
  store.subscribe((s, prev) => {
    // Undo callbacks may retain closed or replaced stores; only the registered store may persist this tab.
    if (s.doc === prev.doc || registry.get(id) !== store) return
    cancelWrite(id)
    pending.set(id, { timer: setTimeout(write, 250), write })
  })
  // Persist new documents immediately so a reload cannot find a saved tab without its document.
  write()
  registry.set(id, store)
  return store
}

export function getDocStore(id: string): DocStore {
  const hit = registry.get(id)
  if (hit) return hit
  let doc: Doc | null = null
  try {
    const raw = safeStorage.getItem(docKey(id))
    if (raw) doc = JSON.parse(raw) as Doc
  } catch {
    doc = null
  }
  return register(id, doc ?? blankDoc())
}

interface TabsState {
  order: string[]
  activeId: string
  starts: string[]
  links: Record<string, string>
  newTab(): string
  openInTab(id: string, doc: Doc, savedId?: string): void
  /** `renamed` = the title clashed with another saved document and got a number. */
  saveTab(id: string): { first: boolean; renamed?: string }
  forkTab(id?: string): string
  closeTab(id: string): void
  closeAll(): void
  activate(id: string): void
  reorder(order: string[]): void
}

/** A tab closed with 不保存: kept only for the undo toast. */
interface Discarded {
  id: string
  index: number
  doc: Doc
  savedId?: string
}

/**
 * Closing keeps a 最近关闭 entry pointing at the saved copy (if any). Unsaved content is discarded, not kept:
 * the caller already asked, and 不保存 means drop it. Returns it so the toast can put the tab back.
 */
function rememberClosedDoc(id: string, { starts, links, order }: TabsState): Discarded | null {
  if (starts.includes(id)) return null
  const doc = getDocStore(id).getState().doc
  const saved = savedOf(links[id])
  if (saved) useLibrary.getState().linkRecent(saved.id)
  return isUnsaved(doc, saved?.doc) ? { id, index: order.indexOf(id), doc, ...(saved ? { savedId: saved.id } : {}) } : null
}

/** One toast for what a close discarded; undo puts those tabs back where they were and drops the blank tab the close added. */
function toastDiscarded(list: Discarded[], added?: string) {
  if (!list.length) return
  const title = list.length === 1 ? list[0].doc.meta.title.trim() || tr('common.untitled') : ''
  toast(list.length === 1 ? tr('storage.discardedChanges', { v0: title }) : tr('storage.discardedChangesToDocuments', { v0: list.length, count: list.length }), {
    action: { label: tr('common.undo'), onClick: () => restoreDiscarded(list, added) },
  })
}

function restoreDiscarded(list: Discarded[], added?: string) {
  const sorted = [...list].sort((a, b) => a.index - b.index)
  for (const d of sorted) {
    if (useTabs.getState().order.includes(d.id)) continue
    const lib = useLibrary.getState()
    const link = d.savedId && lib.docs.some((x) => x.id === d.savedId) && !tabOfSaved(d.savedId) ? d.savedId : undefined
    registry.delete(d.id)
    register(d.id, ownDocId(d.doc, d.id))
    useTabs.setState((s) => {
      const order = [...s.order]
      order.splice(Math.min(d.index, order.length), 0, d.id)
      return { order, links: withLink(s.links, d.id, link) }
    })
    if (link) lib.unlinkRecent(link)
  }
  useTabs.getState().activate(sorted.at(-1)!.id)
  const s = useTabs.getState()
  if (added && s.starts.includes(added) && s.order.length > 1) {
    useTabs.setState({ order: s.order.filter((x) => x !== added), starts: s.starts.filter((x) => x !== added) })
    removeTabStorage(added)
  }
}

/** A docId already open in another tab (the user reopened it meanwhile) becomes a fork, as when opening it twice. */
function ownDocId(doc: Doc, tab: string): Doc {
  const docId = doc.meta.docId
  if (!docId) return { ...doc, meta: { ...doc.meta, docId: newId('d') } }
  if (tabOfDoc(docId, tab)) return { ...doc, meta: { ...doc.meta, docId: newId('d'), forkedFrom: { docId, version: latestVersion(docId), title: doc.meta.title } } }
  return doc
}

function removeTabStorage(id: string) {
  registry.delete(id)
  cancelWrite(id)
  safeStorage.removeItem(docKey(id))
}

const firstId = newId('t')
// Check before creating persist: Zustand v5 can immediately write initial state.
const isFirstVisit = !safeStorage.getItem('pe:tabs')

export const useTabs = create<TabsState>()(
  persist(
    (set, get) => ({
      order: [firstId],
      activeId: firstId,
      starts: [],
      links: {},

      newTab: () => {
        const open = get().starts[0]
        if (open) {
          set({ activeId: open })
          return open
        }
        const id = newId('t')
        set((s) => ({ order: [...s.order, id], activeId: id, starts: [...s.starts, id] }))
        return id
      },
      openInTab: (id, doc, savedId) => {
        registry.delete(id)
        register(id, ownDocId(doc, id))
        set((s) => ({ starts: s.starts.filter((x) => x !== id), activeId: id, links: withLink(s.links, id, savedId) }))
        // The saved doc is open again, so a 最近关闭 entry that only points at it is stale.
        if (savedId) useLibrary.getState().unlinkRecent(savedId)
      },
      saveTab: (id) => {
        const store = getDocStore(id)
        const lib = useLibrary.getState()
        const linked = get().links[id]
        const first = !linked || !lib.docs.some((d) => d.id === linked)
        // Saved documents have unique names: a clashing title is saved as "title 2" and the tab follows.
        const title = store.getState().doc.meta.title
        const others = lib.docs.filter((d) => first || d.id !== linked).map((d) => d.title)
        const free = others.some((t) => sameName(t, title)) ? freeName(title.trim() || tr('common.untitled'), others) : null
        if (free) store.getState().setTitle(free)
        const saved = lib.saveDoc(store.getState().doc, first ? undefined : linked)
        if (first) set((s) => ({ links: withLink(s.links, id, saved.id) }))
        return { first, ...(free ? { renamed: free } : {}) }
      },
      forkTab: (srcId = get().activeId) => {
        const id = newId('t')
        register(id, forkDoc(getDocStore(srcId).getState().doc, srcId))
        set((s) => {
          const order = [...s.order]
          order.splice(order.indexOf(srcId) + 1, 0, id)
          return { order, activeId: id }
        })
        return id
      },
      closeTab: (id) => {
        const state = get()
        const { order, activeId } = state
        const discarded = rememberClosedDoc(id, state)
        set((s) => ({ starts: s.starts.filter((x) => x !== id), links: withLink(s.links, id) }))
        let added: string | undefined
        if (order.length === 1) {
          const nid = get().newTab()
          set({ order: [nid], activeId: nid })
          added = nid
        } else {
          const i = order.indexOf(id)
          const next = order.filter((x) => x !== id)
          set({ order: next, activeId: activeId === id ? next[Math.min(i, next.length - 1)] : activeId })
        }
        removeTabStorage(id)
        if (discarded) toastDiscarded([discarded], added)
      },
      closeAll: () => {
        const state = get()
        const kept = state.order.find((id) => state.starts.includes(id))
        const start = kept ?? newId('t')
        const discarded = state.order.map((id) => rememberClosedDoc(id, state)).filter((d): d is Discarded => !!d)
        set({ order: [start], activeId: start, starts: [start], links: {} })
        for (const id of state.order) {
          if (id !== start) removeTabStorage(id)
        }
        toastDiscarded(discarded, kept ? undefined : start)
      },
      activate: (id) => {
        // Blur first so a focused text box commits its draft before its tab unmounts (tab click, agent, gallery).
        if (id !== get().activeId) commitFocusedDraft()
        set({ activeId: id })
      },
      reorder: (order) => set({ order }),
    }),
    {
      name: 'pe:tabs',
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ order: s.order, activeId: s.activeId, starts: s.starts, links: s.links }),
    },
  ),
)

/** A copy with a fresh docId, a ⑂ title and forkedFrom pointing at the source's latest version. */
export function forkDoc(src: Doc, fallbackId: string): Doc {
  const doc: Doc = structuredClone(src)
  const from = src.meta.docId ?? fallbackId
  doc.meta = { title: forkTitle(src.meta.title, takenDocTitles()), docId: newId('d'), forkedFrom: { docId: from, version: latestVersion(from), title: src.meta.title }, createdAt: Date.now() }
  return doc
}

/** "X ⑂", then "X ⑂2", "X ⑂3"…: the lowest number no saved document or open tab is using. */
export function forkTitle(t: string, taken: Iterable<string>) {
  const root = t.match(/^(.*) ⑂\d*$/)?.[1] ?? t
  const set = new Set([...taken].map(nameKey))
  for (let i = 1; ; i++) {
    const next = `${root} ⑂${i === 1 ? '' : i}`
    if (!set.has(nameKey(next))) return next
  }
}

/** Titles in 我的文档 plus every open document tab. */
export function takenDocTitles(): string[] {
  const { order, starts } = useTabs.getState()
  return [...useLibrary.getState().docs.map((d) => d.title), ...order.filter((id) => !starts.includes(id)).map((id) => getDocStore(id).getState().doc.meta.title)]
}

// Persist the initial tab list explicitly; otherwise reload treats it as a fresh launch and discards edits to its document.
if (isFirstVisit && !registry.has(firstId)) {
  register(firstId, SEED_EXAMPLES ? sampleDoc(exampleLinks) : RELEASE ? introDoc() : blankDoc(tr('common.untitled')))
  useTabs.setState({})
}

export const useActiveDocStore = () => getDocStore(useTabs((s) => s.activeId))

function withLink(links: Record<string, string>, tab: string, savedId?: string) {
  const next = { ...links }
  if (savedId) next[tab] = savedId
  else delete next[tab]
  return next
}

const savedOf = (savedId: string | undefined) => (savedId ? useLibrary.getState().docs.find((d) => d.id === savedId) : undefined)

/** Whether the tab is linked to a document still in 我的文档 (closing it without saving only drops this time's changes). */
export const tabHasSaved = (id: string) => !!savedOf(useTabs.getState().links[id])

export function isTabUnsaved(id: string) {
  const s = useTabs.getState()
  if (s.starts.includes(id)) return false
  return isUnsaved(getDocStore(id).getState().doc, savedOf(s.links[id])?.doc)
}

export function useTabUnsaved(id: string) {
  const doc = useStore(getDocStore(id), (s) => s.doc)
  const savedId = useTabs((s) => s.links[id])
  const saved = useLibrary((s) => (savedId ? s.docs.find((d) => d.id === savedId) : undefined))
  return useMemo(() => isUnsaved(doc, saved?.doc), [doc, saved])
}

export function tabOfDoc(docId: string, except?: string) {
  const s = useTabs.getState()
  return s.order.find((t) => t !== except && !s.starts.includes(t) && getDocStore(t).getState().doc.meta.docId === docId)
}

export function tabOfSaved(savedId: string) {
  const s = useTabs.getState()
  return s.order.find((t) => s.links[t] === savedId && !s.starts.includes(t))
}
