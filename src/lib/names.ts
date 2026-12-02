/** Names are unique within one kind of saved thing; comparison ignores surrounding spaces and letter case. */
export const nameKey = (s: string) => s.trim().toLocaleLowerCase()
export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b)

/** `base` when free, else the lowest free `base 2`, `base 3`, … */
export function freeName(base: string, taken: Iterable<string>): string {
  const b = base.trim()
  const set = new Set([...taken].map(nameKey))
  if (!set.has(nameKey(b))) return b
  for (let i = 2; ; i++) if (!set.has(nameKey(`${b} ${i}`))) return `${b} ${i}`
}

/** The item with this name, other than `self`; used to refuse manual renames that would clash. */
export const nameTaken = <T extends { id: string }>(list: readonly T[], name: string, nameOf: (t: T) => string, self?: string) =>
  list.find((t) => t.id !== self && sameName(nameOf(t), name))

/**
 * Give later duplicates a number: the earliest-created keeps its name, the rest get the lowest free `name N` in creation order.
 * Returns the renames (id → new name); empty when every name is already unique.
 */
export function dedupeNames<T extends { id: string }>(list: readonly T[], nameOf: (t: T) => string, createdOf: (t: T) => number): Map<string, string> {
  const out = new Map<string, string>()
  const taken = new Set(list.map((t) => nameKey(nameOf(t))))
  const seen = new Set<string>()
  const byAge = [...list].sort((a, b) => createdOf(a) - createdOf(b))
  for (const t of byAge) {
    const key = nameKey(nameOf(t))
    if (!seen.has(key)) {
      seen.add(key)
      continue
    }
    const next = freeName(nameOf(t), taken)
    taken.add(nameKey(next))
    seen.add(nameKey(next))
    out.set(t.id, next)
  }
  return out
}
