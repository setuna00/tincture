import type { Doc, DocSettings } from '@/types'

export function emptyDoc(title: string, settings: DocSettings): Doc {
  return { base: { prompt: [], uc: [] }, characters: [], settings, meta: { title, createdAt: Date.now(), blankSettings: structuredClone(settings) } }
}
