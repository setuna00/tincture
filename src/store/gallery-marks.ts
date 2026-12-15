import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { restore, toTrash } from '@/lib/gallery'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { GalleryMarks } from '@/lib/gallery'
import type { GalleryDir } from '@/lib/gallery-stacks'
import { safeStorage } from './storage'

interface MarksState extends GalleryMarks {
  recent: string[]
  dirs: GalleryDir[]
  /** Stack-name keys use v:<versionId> for versions and imp:<content> for imported groups; image-name keys are image IDs. */
  stackNames: Record<string, string>
  imageNames: Record<string, string>
  covers: Record<string, number>
}

export const useMarks = create<MarksState>()(
  persist(() => ({ fav: {}, trash: {}, recent: [] as string[], dirs: [] as GalleryDir[], stackNames: {} as Record<string, string>, imageNames: {} as Record<string, string>, covers: {} as Record<string, number> }), {
    name: 'pe:gallery',
    version: 1,
    storage: createJSONStorage(() => safeStorage),
  }),
)

// Keep in-flight deletes out of persisted marks. Queued images remain restorable until their DELETE starts.
export const usePurging = create<ReadonlySet<string>>(() => new Set<string>())

export function markPurging(id: string, busy: boolean) {
  const current = usePurging.getState()
  if (current.has(id) === busy) return
  const next = new Set(current)
  if (busy) next.add(id)
  else next.delete(id)
  usePurging.setState(next, true)
}

export const pickCover = (id: string) => useMarks.setState((s) => ({ covers: { ...s.covers, [id]: Date.now() } }))

export function moveImagesToTrash(ids: readonly string[], onUndo?: () => void) {
  const fresh = ids.filter((id) => !(id in useMarks.getState().trash))
  if (!fresh.length) return
  useMarks.setState(toTrash(useMarks.getState(), fresh, Date.now()))
  toast(fresh.length > 1 ? tr('gallery.galleryMarks.movedImagesToTrash', { v0: fresh.length, count: fresh.length }) : tr('gallery.galleryMarks.movedImageToTrash'), {
    id: 'gallery-trash',
    action: {
      label: tr('gallery.galleryMarks.undo'),
      onClick: () => {
        const marks = useMarks.getState()
        const available = fresh.filter((id) => id in marks.trash && !usePurging.getState().has(id))
        if (!available.length) return
        useMarks.setState(restore(marks, available))
        onUndo?.()
      },
    },
  })
}
