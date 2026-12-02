import { useTranslation } from 'react-i18next'
import { create } from 'zustand'
import { useGen, type Running } from '@/store/gen'
import { runningText } from './action-meta'

type Announcement = Pick<Running, 'tabId' | 'docId'> & (Pick<Running, 'job'> | { count: number })
const useAnnouncement = create<Announcement | null>(() => null)

// Observe the run across panel unmounts so returning to a batch counts its earlier results too.
let priorIds = new Set<string>()
const unsubscribe = useGen.subscribe(({ running, history }, prev) => {
  if (!!running === !!prev.running) return
  if (running) {
    const { tabId, docId, job } = running
    priorIds = new Set(history[docId]?.map((img) => img.id))
    useAnnouncement.setState({ tabId, docId, job }, true)
  } else if (prev.running) {
    const { tabId, docId } = prev.running
    const count = history[docId]?.filter((img) => img.label !== 'import' && !priorIds.has(img.id)).length ?? 0
    priorIds.clear()
    useAnnouncement.setState(count ? { tabId, docId, count } : null, true)
  }
})
if (import.meta.hot) import.meta.hot.dispose(unsubscribe)

export function GenerationStatus({ tabId, docId }: { tabId: string; docId: string }) {
  const { t } = useTranslation()
  const status = useAnnouncement((s) => s?.tabId === tabId && s.docId === docId ? s : null)
  let text = ''
  if (status && 'count' in status) text = t('gen.page.generated', { count: status.count })
  else if (status) text = status.job.type === 'action' ? runningText(status.job.action, null) : t(status.job.type === 'inpaint' ? 'gen.actions.inpainting' : 'gen.page.generating')
  return <span role="status" className="sr-only">{text}</span>
}
