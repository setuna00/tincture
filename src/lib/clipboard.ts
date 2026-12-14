// Plain-HTTP LAN access to the Docker version is an insecure context without navigator.clipboard. Text falls back to
// execCommand('copy'); images cannot, so their copy actions are disabled there (canCopyImage).
// Secure contexts (https, localhost, the desktop app) keep using the native API.

export async function writeClipboardText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text)
  if (!copyBySelection(text)) throw new Error('Copy failed')
}

export const canCopyImage = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write

/** Must run inside the click: execCommand needs the user's activation. */
function copyBySelection(text: string): boolean {
  const el = document.createElement('textarea')
  el.value = text
  el.readOnly = true
  el.setAttribute('aria-hidden', 'true')
  el.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none'
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selection = document.getSelection()
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)) : []
  // Open menus and dialogs trap focus: a textarea placed outside them loses focus (and its selection) at once, and
  // execCommand then reports success having copied nothing. Next to the focused element it stays inside the trap.
  ;(active && active !== document.body ? (active.parentElement ?? document.body) : document.body).append(el)
  el.focus({ preventScroll: true })
  el.select()
  let ok = false
  try {
    ok = document.activeElement === el && document.execCommand('copy')
  } catch {
    ok = false
  } finally {
    el.remove()
    active?.focus({ preventScroll: true })
    if (selection && ranges.length) {
      selection.removeAllRanges()
      for (const r of ranges) selection.addRange(r)
    }
  }
  return ok
}
