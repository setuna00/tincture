import { dedupeNames } from '@/lib/names'
import { useMarks } from './gallery-marks'
import { useLibrary } from './library'
import { useLists } from './lists'
import { getDocStore, tabOfSaved } from './tabs'

/**
 * Names are unique per kind. Older data (forks, imports, saves) may hold duplicates: the earliest keeps its name, later ones get a number.
 * Runs at startup and changes nothing when every name is unique; returns how many items were renamed.
 */
export function dedupeSavedNames(): number {
  let n = 0
  const lib = useLibrary.getState()

  const docs = dedupeNames(lib.docs, (d) => d.title, (d) => d.createdAt)
  for (const [id, title] of docs) {
    lib.renameDoc(id, title)
    const open = tabOfSaved(id)
    if (open) getDocStore(open).getState().setTitle(title)
  }
  n += docs.size

  const secs = dedupeNames(lib.sectionTemplates, (t) => t.name, (t) => t.createdAt)
  const chars = dedupeNames(lib.characterTemplates, (t) => t.name, (t) => t.createdAt)
  const cols = dedupeNames(lib.artistCollections, (c) => c.title, (c) => c.createdAt)
  if (secs.size || chars.size || cols.size)
    useLibrary.setState((s) => ({
      sectionTemplates: s.sectionTemplates.map((t) => (secs.has(t.id) ? { ...t, name: secs.get(t.id)! } : t)),
      characterTemplates: s.characterTemplates.map((t) => (chars.has(t.id) ? { ...t, name: chars.get(t.id)! } : t)),
      artistCollections: s.artistCollections.map((c) => (cols.has(c.id) ? { ...c, title: cols.get(c.id)! } : c)),
    }))
  n += secs.size + chars.size + cols.size

  const dirs = dedupeNames(useMarks.getState().dirs, (d) => d.name, (d) => d.createdAt)
  if (dirs.size) useMarks.setState((s) => ({ dirs: s.dirs.map((d) => (dirs.has(d.id) ? { ...d, name: dirs.get(d.id)! } : d)) }))
  n += dirs.size

  const lists = useLists.getState()
  const ln = dedupeNames(lists.lists, (l) => l.name, (l) => l.createdAt)
  if (ln.size) lists.replaceLists(lists.lists.map((l) => (ln.has(l.id) ? { ...l, name: ln.get(l.id)! } : l)))
  n += ln.size
  return n
}
