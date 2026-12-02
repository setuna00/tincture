import { t as tr } from '@/i18n'
import type { ReactNode } from 'react'
import { create } from 'zustand'

export type ConfirmChoice = 'ok' | 'discard' | 'cancel'

export interface ConfirmAsk {
  kind: 'delete' | 'save' | 'spend' | 'edit'
  title: string
  body: ReactNode
  action: string
  price?: number
  focusContent?: boolean
  refocus?: HTMLElement | null
  resolve: (choice: ConfirmChoice) => void
}

export const useConfirm = create<{ ask: ConfirmAsk | null }>(() => ({ ask: null }))

export function closeConfirm(choice: ConfirmChoice, ask: ConfirmAsk | null = useConfirm.getState().ask) {
  if (!ask || useConfirm.getState().ask !== ask) return
  useConfirm.setState({ ask: null })
  ask.resolve(choice)
}

function openAsk(o: Omit<ConfirmAsk, 'resolve'>): { ask: ConfirmAsk; choice: Promise<ConfirmChoice> } {
  closeConfirm('cancel')
  let ask!: ConfirmAsk
  // Trap dialog focus so a closing Radix menu cannot restore focus to its trigger outside the dialog.
  const choice = new Promise<ConfirmChoice>((resolve) => {
    ask = { ...o, resolve }
  })
  useConfirm.setState({ ask })
  return { ask, choice }
}

function open(o: Omit<ConfirmAsk, 'resolve'>): Promise<ConfirmChoice> {
  return openAsk(o).choice
}

export async function confirmDelete(o: Omit<ConfirmAsk, 'resolve' | 'kind'>): Promise<boolean> {
  return (await open({ ...o, kind: 'delete' })) === 'ok'
}

async function askSave(title: string, body: string, action: string): Promise<'save' | 'discard' | 'cancel'> {
  const c = await open({ kind: 'save', title, body, action })
  return c === 'ok' ? 'save' : c
}

export function confirmSave(title: string, body: string) {
  return askSave(tr('storage.saveChanges', { v0: title }), body, tr('common.save'))
}

export function confirmSaveAll(count: number) {
  return askSave(tr('storage.saveChangesToDocuments', { v0: count }), tr('storage.discardAllChanges'), tr('common.saveAll'))
}

export function confirmSpend(o: { title: string; body: string; action: string; price: number; focusContent?: boolean }): { ok: Promise<boolean>; close: () => void } {
  return confirmAction({ ...o, kind: 'spend' })
}

export function confirmEdit(title: string, body: string) {
  return confirmAction({ title, body, action: tr('ai.apply'), kind: 'edit' })
}

/** A plain (non-destructive-styled) confirmation with its own action label. */
export function confirmChange(title: string, body: string, action: string): Promise<boolean> {
  return confirmAction({ title, body, action, kind: 'edit' }).ok
}

function confirmAction(o: Omit<ConfirmAsk, 'resolve'>) {
  const { ask, choice } = openAsk(o)
  return { ok: choice.then((c) => c === 'ok'), close: () => closeConfirm('cancel', ask) }
}
