import { t as tr } from '@/i18n'
import { flushSync } from 'react-dom'
import { toast } from 'sonner'
import { confirmSave, confirmSaveAll } from './confirm'
import { notStored } from './storage'
import { commitFocusedDraft, getDocStore, isTabUnsaved, tabHasSaved, useTabs } from './tabs'

export function saveTab(id: string) {
  // Focus must see the committed text when its handler starts the next draft.
  const restore = id === useTabs.getState().activeId ? flushSync(commitFocusedDraft) : undefined
  try {
    if (!isTabUnsaved(id)) return
    const r = useTabs.getState().saveTab(id)
    if (notStored('pe:library')) return
    if (r.renamed) toast.success(tr('storage.savedAs', { v0: r.renamed }))
    else if (r.first) toast.success(tr('storage.savedToDocuments'))
  } finally {
    restore?.()
  }
}

/** 不保存 drops the whole document unless 我的文档 still has its saved copy. */
const discardBody = (id: string) => tr(tabHasSaved(id) ? 'storage.discardChanges' : 'storage.discardDoc')

export async function requestCloseTab(id: string) {
  if (id === useTabs.getState().activeId) commitFocusedDraft()
  if (!isTabUnsaved(id)) return useTabs.getState().closeTab(id)
  const choice = await confirmSave(getDocStore(id).getState().doc.meta.title, discardBody(id))
  if (choice === 'cancel') return
  if (choice === 'save') useTabs.getState().saveTab(id)
  useTabs.getState().closeTab(id)
}

export async function requestCloseAllTabs() {
  commitFocusedDraft()
  const unsaved = useTabs.getState().order.filter(isTabUnsaved)
  if (unsaved.length) {
    const choice = unsaved.length === 1
      ? await confirmSave(getDocStore(unsaved[0]).getState().doc.meta.title, discardBody(unsaved[0]))
      : await confirmSaveAll(unsaved.length)
    if (choice === 'cancel') return
    if (choice === 'save') {
      // The agent can open or edit documents while the confirmation is on screen.
      for (const id of useTabs.getState().order.filter(isTabUnsaved)) useTabs.getState().saveTab(id)
    }
  }
  useTabs.getState().closeAll()
}
