/** Windows treats these device names as reserved even when a file extension is present. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

const MAX_STEM = 180

function truncate(name: string, limit: number) {
  // Windows measures UTF-16 units. Never split a surrogate pair at the boundary.
  const end = name.charCodeAt(limit - 1)
  return name.slice(0, end >= 0xd800 && end <= 0xdbff ? limit - 1 : limit)
}

export function safeName(name: string): string {
  // oxlint-disable-next-line no-control-regex -- 控制字符正是要换掉的
  let s = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim()
  s = truncate(s, MAX_STEM).replace(/[. ]+$/, '')
  if (!s) s = 'image'
  if (RESERVED.test(s)) s = `_${s}`
  return s
}

/** Resolve collisions on the exact stem that the main process will write. */
export function reserveDragName(raw: string, taken: Set<string>): string {
  const base = safeName(raw)
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = ` (${n})`
    name = truncate(base, MAX_STEM - suffix.length) + suffix
  }
  taken.add(name.toLowerCase())
  return name
}
