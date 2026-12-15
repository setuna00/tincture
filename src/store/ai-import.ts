// Keep state exports outside component modules so React Fast Refresh does not reload the entire page.
import { t as tr } from '@/i18n'
import { writeClipboardText } from '@/lib/clipboard'
import { create } from 'zustand'
import { toast } from 'sonner'
import { aiFileName, aiPromptFile, aiPromptText, docFromReply, findAiJson, planReply, type AiOptions, type AiPlan } from '@/lib/ai-doc'
import { emptyDoc } from '@/lib/empty-doc'
import type { Doc } from '@/types'
import { newDocSettings, usePrefs } from './prefs'
import { getDocStore, useTabs } from './tabs'

export type AgentReview = { applied: string[]; rejected?: string[] } | 'cancelled' | 'replaced' | 'timeout'
type OnApplied = (picked: number, total: number, after: Doc, rejected: string[], before: Doc) => void

export type AiPreview = {
  plan: AiPlan
  source: string
  request: string
  tabId: string
} & ({ agent: (r: AgentReview) => void; onApplied: null } | { agent: null; onApplied: OnApplied | null })

interface AiImportState {
  open: boolean
  preview: AiPreview | null
  error: string | null
}

export const useAiImport = create<AiImportState>(() => ({ open: false, preview: null, error: null }))

export function settleAgent(r: AgentReview) {
  const { preview } = useAiImport.getState()
  if (!preview?.agent) return
  useAiImport.setState({ preview: { ...preview, agent: null } })
  preview.agent(r)
}

export const closeAiImport = () => {
  settleAgent('cancelled')
  useAiImport.setState({ open: false })
}

export const AGENT_SOURCE = 'agent'

function openImport(preview: AiPreview | null, error: string | null = null) {
  settleAgent('replaced')
  useAiImport.setState({ open: true, preview, error }, true)
}

/** Closes the preview after `ms` if the user has not answered, so it cannot apply after the agent stopped waiting. */
export function reviewAgentPlan(tabId: string, plan: AiPlan, request: string, ms: number): Promise<AgentReview> {
  return new Promise((resolve) => {
    const agent = (r: AgentReview) => {
      clearTimeout(timer)
      resolve(r)
    }
    const timer = setTimeout(() => {
      if (useAiImport.getState().preview?.agent !== agent) return
      settleAgent('timeout')
      useAiImport.setState({ open: false })
    }, ms)
    openImport({ plan, source: AGENT_SOURCE, request, tabId, agent, onApplied: null })
  })
}

export const openAiPaste = (error: string | null = null) => openImport(null, error)

export const aiOptions = (): AiOptions => ({ nsfw: usePrefs.getState().nsfw !== 'off' })

export const notAiReply = () => tr('ai.noAiResponseFoundRequiresJsonContaining')

/** On the start page there is no document to change: the reply becomes a new document in that tab. */
function openReplyAsDoc(tabId: string, raw: Record<string, unknown>) {
  closeAiImport()
  const made = docFromReply(emptyDoc(tr('common.untitled'), newDocSettings()), raw, aiOptions())
  if (!made) return void toast.error(tr('ai.noDocumentContentFound'))
  useTabs.getState().openInTab(tabId, made.doc)
  if (made.skipped.length) toast(tr('ai.someContentNotImported'), { description: made.skipped.join('\n') })
}

export function importAiText(text: string, source: string, request = '', onApplied: OnApplied | null = null): boolean {
  const raw = findAiJson(text)
  if (!raw) return false
  const { activeId: tabId, starts } = useTabs.getState()
  if (starts.includes(tabId)) {
    openReplyAsDoc(tabId, raw)
    return true
  }
  const plan = planReply(getDocStore(tabId).getState().doc, raw, aiOptions())
  if (!plan.changes.length && !plan.skipped.length && !plan.comment) {
    toast(tr('ai.aiResponseMatchesTheCurrentDocumentNo'))
    closeAiImport()
    return true
  }
  openImport({ plan, source, request, tabId, agent: null, onApplied })
  return true
}

export const previewAiPlan = (raw: string, request: string, onApplied: OnApplied) => importAiText(raw, tr('ai.aiResponse'), request, onApplied)

export async function importAiFile(file: File) {
  const text = await file.text()
  if (!importAiText(text, file.name)) {
    if (useAiImport.getState().open) useAiImport.setState({ error: notAiReply() })
    else toast.error(tr('ai.isNotAnAiResponse', { v0: file.name }))
  }
}

export const isJsonFile = (f: File) => f.type === 'application/json' || /\.json$/i.test(f.name)

export async function copyAiPrompt(doc: Doc): Promise<boolean> {
  try {
    await writeClipboardText(aiPromptText(doc, aiOptions()))
    toast.success(tr('ai.copiedContentForAi'), { description: tr('ai.pasteIntoAiAndAddARequest') })
    return true
  } catch {
    toast.error(tr('common.clipboardDenied'))
    return false
  }
}

export function saveAiPrompt(doc: Doc) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([aiPromptFile(doc, aiOptions())], { type: 'application/json' }))
  a.download = aiFileName(doc.meta.title)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export async function pasteAiReply() {
  let text: string
  try {
    text = await navigator.clipboard.readText()
  } catch {
    return openAiPaste()
  }
  if (!importAiText(text, tr('editor.naiImport.pastedResponse'))) openAiPaste(notAiReply())
}

export function importAiPicked(f: File | undefined) {
  if (!f) return
  if (!isJsonFile(f)) return void toast.error(tr('ai.isNotAJsonFile', { v0: f.name }))
  void importAiFile(f)
}
