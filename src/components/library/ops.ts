import { t as tr } from '@/i18n'
import { toast } from 'sonner'
import { baseName, canMoveFolder, cleanName, dissolve, folderPaths, inPath, joinPath, parentPath, relocate, remapOpenFolders, renamedPath, workNames } from '@/lib/library-ops'
import { confirmDelete } from '@/store/confirm'
import { useLibrary, type LibraryUndo } from '@/store/library'
import { usePrefs } from '@/store/prefs'
import { folderNode, kindOf, NONE, pathOf, useLibPage, workNode, type Kind } from './state'

const folderLabel = (p: string) => p || tr('library.ops.rootFolder')
const workLabel = (w: string) => w || tr('library.ops.noAssociatedWork')

function undoToast(text: string, u: LibraryUndo, back?: { open?: { before: Record<string, boolean>; after: Record<string, boolean> }; node?: { from: string; to: string } }) {
  toast(text, {
    action: {
      label: tr('library.ops.undo'),
      onClick: () => {
        useLibrary.getState().undoLibrary(u)
        if (back?.open && usePrefs.getState().openFolders === back.open.after) usePrefs.getState().set({ openFolders: back.open.before })
        if (back?.node && useLibPage.getState().node === back.node.to) useLibPage.getState().set({ node: back.node.from, selected: [] })
      },
    },
  })
}

function remapFolders(fn: (folder: string) => string) {
  const u = useLibrary.getState().remapFolders(fn)
  const before = usePrefs.getState().openFolders
  const after = remapOpenFolders(before, fn)
  usePrefs.getState().set({ openFolders: after })
  return { u, open: { before, after } }
}

export function moveTemplates(kind: Kind, ids: string[], target: string) {
  const lib = useLibrary.getState()
  const u = kind === 's' ? lib.moveSectionTemplates(ids, target) : lib.moveCharacterTemplates(ids, target)
  if (!u.count) return
  undoToast(tr('library.ops.movedTemplatesTo', { v0: u.count, v1: kind === 's' ? folderLabel(target) : workLabel(target), count: u.count }), u)
}

export function mergeInto(node: string, name: string): { name: string; count: number } | null {
  const p = pathOf(node)
  const lib = useLibrary.getState()
  if (kindOf(node) === 's') {
    const to = renamedPath(p, name)
    if (!cleanName(name) || to === p || !folderPaths(lib.sectionTemplates.map((t) => t.folder)).includes(to)) return null
    return { name: baseName(to), count: lib.sectionTemplates.filter((t) => inPath(t.folder, to) || inPath(t.folder, p)).length }
  }
  const to = name.trim()
  if (!to || to === p || !workNames(lib.characterTemplates.map((t) => t.work)).includes(to)) return null
  return { name: to, count: lib.characterTemplates.filter((t) => t.work?.trim() === to || t.work?.trim() === p).length }
}

export function renameNode(node: string, name: string) {
  const p = pathOf(node)
  const set = useLibPage.getState().set
  if (kindOf(node) === 's') {
    const to = renamedPath(p, name)
    if (!cleanName(name) || to === p) return
    const merged = folderPaths(useLibrary.getState().sectionTemplates.map((t) => t.folder)).includes(to)
    const { u, open } = remapFolders(relocate(p, to))
    set({ node: folderNode(to) })
    undoToast(merged ? tr('library.ops.mergedIntoTemplates', { v0: baseName(p), v1: baseName(to), v2: u.count, count: u.count }) : tr('library.ops.renamedTo', { v0: baseName(to) }), u, { open, node: { from: node, to: folderNode(to) } })
  } else {
    const to = name.trim()
    if (!to || to === p) return
    const merged = workNames(useLibrary.getState().characterTemplates.map((t) => t.work)).includes(to)
    const u = useLibrary.getState().remapWorks((w) => (w === p ? to : w))
    const before = usePrefs.getState().openFolders
    const closed = before[`work-closed:${p}`]
    if (closed !== undefined) {
      const { [`work-closed:${p}`]: _old, ...rest } = before
      usePrefs.getState().set({ openFolders: { ...rest, [`work-closed:${to}`]: closed } })
    }
    set({ node: workNode(to) })
    const total = useLibrary.getState().characterTemplates.filter((t) => t.work === to).length
    undoToast(merged ? tr('library.ops.mergedIntoCharacterTemplates', { v0: p, v1: to, v2: total, count: total }) : tr('library.ops.renamedTo', { v0: to }), u, {
      open: closed !== undefined ? { before, after: usePrefs.getState().openFolders } : undefined,
      node: { from: node, to: workNode(to) },
    })
  }
}

export function moveFolder(from: string, into: string) {
  if (!canMoveFolder(from, into)) return
  const to = joinPath(into, baseName(from))
  const merged = folderPaths(useLibrary.getState().sectionTemplates.map((t) => t.folder)).includes(to)
  const { u, open } = remapFolders(relocate(from, to))
  const page = useLibPage.getState()
  const followed = page.node === folderNode(from) || pathOf(page.node).startsWith(`${from}/`)
  if (followed) page.set({ node: folderNode(relocate(from, to)(pathOf(page.node))) })
  undoToast(merged ? tr('library.ops.mergedIntoTemplates', { v0: baseName(from), v1: to, v2: u.count, count: u.count }) : tr('library.ops.movedFolderTo', { v0: baseName(from), v1: folderLabel(into) }), u, {
    open,
    node: followed ? { from: page.node, to: useLibPage.getState().node } : undefined,
  })
}

export async function deleteNode(node: string) {
  const p = pathOf(node)
  if (!p || p === NONE) return
  const lib = useLibrary.getState()
  if (kindOf(node) === 's') {
    const inside = lib.sectionTemplates.filter((t) => t.folder === p || t.folder.startsWith(`${p}/`)).length
    const subs = folderPaths(lib.sectionTemplates.map((t) => t.folder)).filter((f) => parentPath(f) === p).map(baseName)
    const up = folderLabel(parentPath(p))
    const ok = await confirmDelete({
      title: tr('library.ops.deleteFolder', { v0: baseName(p) }),
      body: tr('library.ops.templatesWillMoveTo', { v0: inside, v1: subs.length ? tr('library.ops.alongWithSubfolders', { v0: subs.join(' / ') }) : '', v2: up, count: inside }),
      action: tr('library.ops.deleteFolder2'),
    })
    if (!ok) return
    const { u, open } = remapFolders(dissolve(p))
    const to = folderNode(parentPath(p))
    useLibPage.getState().set({ node: to, selected: [] })
    undoToast(tr('library.ops.deletedFolderMovedTemplatesTo', { v0: baseName(p), v1: u.count, v2: up, count: u.count }), u, { open, node: { from: node, to } })
  } else {
    const inside = lib.characterTemplates.filter((t) => t.work?.trim() === p).length
    const ok = await confirmDelete({
      title: tr('library.ops.deleteWork', { v0: p }),
      body: tr('library.ops.characterTemplatesWillMoveToNoAssociated', { v0: inside, count: inside }),
      action: tr('library.ops.deleteWork2'),
    })
    if (!ok) return
    const u = useLibrary.getState().remapWorks((w) => (w === p ? '' : w))
    const to = workNode('')
    useLibPage.getState().set({ node: to, selected: [] })
    undoToast(tr('library.ops.deletedWorkMovedCharacterTemplatesToNo', { v0: p, v1: u.count, count: u.count }), u, { node: { from: node, to } })
  }
}

export async function deleteTemplates(kind: Kind, ids: string[]) {
  if (!ids.length) return
  const lib = useLibrary.getState()
  const what = (kind === 's' ? tr('library.ops.blockTemplate') : tr('library.ops.characterTemplate')).toLowerCase()
  const one = ids.length === 1 ? (kind === 's' ? lib.sectionTemplates : lib.characterTemplates).find((t) => t.id === ids[0])?.name : null
  const ok = await confirmDelete({
    title: one ? tr('library.ops.delete', { v0: what, v1: one }) : tr('library.ops.deleteS', { v0: ids.length, v1: what, count: ids.length }),
    body: tr('library.ops.inDocumentsAreUnaffected', { v0: (kind === 's' ? tr('library.ops.blocksAlreadyInserted') : tr('library.ops.charactersAlreadyAdded')).toLowerCase() }),
    action: tr('library.ops.deleteTemplate'),
  })
  if (!ok) return
  const u = kind === 's' ? lib.removeTemplates(ids, []) : lib.removeTemplates([], ids)
  useLibPage.getState().set({ selected: [], anchor: null })
  const deletedKey = kind === 's' ? 'editor.templatePanel.deletedBlockTemplate' : 'editor.characterLibrary.deletedCharacterTemplate'
  undoToast(one ? tr(deletedKey, { v0: one }) : tr('library.ops.deletedTemplates', { v0: u.count, count: u.count }), u)
}

