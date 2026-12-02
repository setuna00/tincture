import type { CharacterTemplate } from '@/store/library'
import type { Character } from '@/types'
import { baseIds, hasExtraSections, sameAsTemplate } from './char-template'
import { freeName, nameTaken } from './names'

type Linked = { template: CharacterTemplate; edited: boolean } | null

const linkOf = (c: Character, templates: readonly CharacterTemplate[]): Linked => {
  const template = c.templateId ? templates.find((t) => t.id === c.templateId) : undefined
  return template ? { template, edited: !!c.templateEdited } : null
}

/**
 * What the save box opens with. Unlinked: the character's name (numbered if taken), every section.
 * Linked, template sections unchanged: a numbered copy of the template name with every section (a variant).
 * Linked and edited: the template's own name (= overwrite) with only the template's sections.
 */
export function saveDefaults(c: Character, label: string, templates: readonly CharacterTemplate[]): { name: string; picked: string[] } {
  const all = [...c.prompt, ...c.uc].map((s) => s.id)
  const link = linkOf(c, templates)
  const names = templates.map((t) => t.name)
  if (!link) return { name: freeName(label, names), picked: all }
  if (!link.edited) return { name: freeName(link.template.name, names), picked: all }
  const base = baseIds(c)
  const picked = all.filter((id) => base.has(id))
  return { name: link.template.name, picked: picked.length ? picked : all }
}

export type SaveMode =
  | { kind: 'new' }
  | { kind: 'overwrite'; template: CharacterTemplate }
  | { kind: 'same'; template: CharacterTemplate }
  | { kind: 'clash'; template: CharacterTemplate }
  | { kind: 'empty' }

/** The name decides: new name = new template; the linked template's name = overwrite it; any other template's name = refused. */
export function saveMode(c: Character, name: string, picked: ReadonlySet<string>, templates: readonly CharacterTemplate[]): SaveMode {
  if (!name.trim() || ![...c.prompt, ...c.uc].some((s) => picked.has(s.id))) return { kind: 'empty' }
  const hit = nameTaken(templates, name, (t) => t.name)
  if (!hit) return { kind: 'new' }
  if (hit.id !== c.templateId) return { kind: 'clash', template: hit }
  return sameAsTemplate(c, picked, hit) ? { kind: 'same', template: hit } : { kind: 'overwrite', template: hit }
}

/** Menu / panel entry is greyed only when saving could change nothing: linked, unchanged, no image-specific sections. */
export function saveDisabledFor(c: Character, templates: readonly CharacterTemplate[]): CharacterTemplate | null {
  const link = linkOf(c, templates)
  return link && !link.edited && !hasExtraSections(c) ? link.template : null
}
