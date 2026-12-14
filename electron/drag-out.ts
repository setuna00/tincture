// Drop targets may read files after the drag ends, so retain them until application startup or shutdown.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const EXTS = new Set(['png', 'webp', 'jpg'])
/** Windows treats these device names as reserved even when a file extension is present. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

export function safeName(name: string): string {
  // oxlint-disable-next-line no-control-regex -- 控制字符正是要换掉的
  let s = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/[. ]+$/, '').trim()
  if (!s) s = 'image'
  if (RESERVED.test(s)) s = `_${s}`
  return s.slice(0, 180)
}

/** Node 24 rmSync can silently leave paths containing Chinese characters; remove entries explicitly instead. */
function removeTree(p: string) {
  let entries
  try {
    entries = readdirSync(p, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const child = path.join(p, e.name)
    try {
      if (e.isDirectory()) removeTree(child)
      else unlinkSync(child)
    } catch {
    }
  }
  try {
    rmdirSync(p)
  } catch {
  }
}

export class DragFiles {
  private known = new Map<string, string>()
  readonly root: string
  constructor(root: string) {
    this.root = root
  }

  clear() {
    this.known.clear()
    removeTree(this.root)
  }

  find(key: string): string | null {
    const p = this.known.get(key)
    return p && existsSync(p) ? p : null
  }

  write(key: string, name: string, ext: string, bytes: Uint8Array): string {
    if (!EXTS.has(ext)) throw new Error(`不认的格式 ${ext}`)
    const dir = path.join(this.root, createHash('sha1').update(key).digest('hex').slice(0, 16))
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `${safeName(name)}.${ext}`)
    writeFileSync(file, bytes)
    this.known.set(key, file)
    return file
  }

  /** Only export files inside the drag directory so a renderer-supplied path cannot expose arbitrary local files. */
  owns(p: string): boolean {
    const rel = path.relative(this.root, path.resolve(p))
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel) && existsSync(p)
  }
}

type DragItem = Parameters<Electron.WebContents['startDrag']>[0]
type InputListener = (event: unknown, input: Pick<Electron.InputEvent, 'type' | 'modifiers'>) => void
export interface DragContents {
  startDrag(item: DragItem): void
  send(channel: string): void
  isDestroyed(): boolean
  on(event: 'input-event', listener: InputListener): unknown
  off(event: 'input-event', listener: InputListener): unknown
}

/**
 * Windows and Linux run the drag in a nested loop, so startDrag returns after the drop; macOS only begins the session (drag_util_mac.mm).
 * Linux (Electron 45 / Chromium 156): DragFileItems (drag_util_views.cc) → DesktopDragDropClientOzone::StartDragAndDrop, which
 * waits for the platform window's StartDrag: on X11 X11WholeScreenMoveLoop::RunMoveLoop, on Wayland WaylandWindow::StartDrag,
 * each a nested base::RunLoop that quits when the drag session ends. A drag that cannot start returns at once, which is also an end.
 */
export const dragReturnsBeforeDrop = (platform: NodeJS.Platform) => platform === 'darwin'

/** A native drag session swallows mouse events, so the next one the page gets without the left button held means the drop happened. */
export function dragOver(input: Pick<Electron.InputEvent, 'type' | 'modifiers'>): boolean {
  if (input.type === 'mouseUp' || input.type === 'mouseDown') return true
  return ['mouseMove', 'mouseEnter', 'mouseLeave'].includes(input.type) && !input.modifiers?.includes('leftbuttondown')
}

/** Sends pe:drag-end once the drop happened, whether or not startDrag waited for it; the page blocks drops on itself until then. */
export function runDrag(wc: DragContents, item: DragItem, platform: NodeJS.Platform) {
  let early = false
  try {
    wc.startDrag(item)
    early = dragReturnsBeforeDrop(platform)
  } finally {
    if (early) {
      const onInput: InputListener = (_e, input) => {
        if (!dragOver(input)) return
        wc.off('input-event', onInput)
        if (!wc.isDestroyed()) wc.send('pe:drag-end')
      }
      wc.on('input-event', onInput)
    } else if (!wc.isDestroyed()) wc.send('pe:drag-end')
  }
}

/**
 * Electron's startDrag returns without dragging when the image is empty (WebContents::StartDrag); when the page could not draw
 * one, macOS and Linux use the app icon instead. Windows keeps its existing behaviour.
 */
export function dragIcon<T extends { isEmpty(): boolean }>(icon: T, platform: NodeJS.Platform, fallback: () => T): T {
  return platform !== 'win32' && icon.isEmpty() ? fallback() : icon
}
