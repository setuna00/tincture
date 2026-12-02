import { createStore } from 'zustand/vanilla'

// The editor renders the footer for the active tab only.
const footer = createStore<{ tabId: string; el: HTMLElement } | null>(() => null)

export function registerGenFooter(tabId: string, el: HTMLElement) {
  footer.setState({ tabId, el }, true)
  return () => {
    if (footer.getState()?.el === el) footer.setState(null, true)
  }
}

export async function genButtonShown(tabId: string): Promise<boolean> {
  const visible = () => {
    const current = footer.getState()
    return current?.tabId === tabId && window.innerWidth >= 768 && !!current.el.querySelector('[data-testid=gen-button]')?.getClientRects().length
  }
  if (visible()) return true
  return new Promise((resolve) => {
    const finish = (shown: boolean) => {
      off()
      window.removeEventListener('resize', check)
      clearTimeout(timer)
      resolve(shown)
    }
    const check = () => { if (visible()) finish(true) }
    const off = footer.subscribe(check)
    window.addEventListener('resize', check)
    // Timers still run in minimized windows, where animation frames can stop.
    const timer = setTimeout(() => finish(visible()), 1000)
  })
}
