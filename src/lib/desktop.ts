import { themeMode } from './theme'

export type Platform = 'win' | 'mac' | 'linux'

export interface DesktopApp {
  platform: Platform
  /** macOS: px from the window's left edge to the right of the traffic lights plus a margin; 0 or absent elsewhere. */
  titleBarInsetLeft?: number
  /** mode: the theme setting; the macOS window uses it for the traffic lights, menus and system dialogs. */
  setTheme(theme: { shell: string; symbol: string; mode?: 'system' | 'light' | 'dark' }): void
  setLanguage(lang: 'zh' | 'en'): void
  /** Tokens must remain in OS-encrypted storage; reject writes when OS encryption is unavailable. */
  token: { get(): Promise<string>; set(token: string): Promise<void> }
  /** AI keys use the same encrypted storage as NAI tokens; the payload is a service-id-to-key JSON map. */
  aiKeys: { get(): Promise<string>; set(keys: string): Promise<void> }
  pickFolder(current: string): Promise<string | null>
  dragOut: {
    find(key: string): Promise<string | null>
    write(file: { key: string; name: string; ext: string; bytes: Uint8Array }): Promise<string>
    start(paths: string[], icon: Uint8Array, scale: number): void
    onEnd(cb: () => void): void
  }
  flash(): void
  /** Called once the app is in background mode (started or relaunched with --background). */
  onBackground(cb: () => void): void
  /** True while a background-mode window is hidden: nobody can answer a confirmation. */
  unattended(): Promise<boolean>
  /** The main process hides the window and awaits cb so generation and pending library writes finish before exit. */
  onBeforeClose(cb: () => Promise<boolean>, onCancel: () => void): void
}

export const desktop: DesktopApp | undefined = typeof window !== 'undefined' ? (window as { peApp?: DesktopApp }).peApp : undefined

/** Browsers report e.g. "macOS" / "Windows" / "Linux" (userAgentData) or "MacIntel" / "Win32" / "iPhone" (navigator.platform); Apple devices count as mac. */
export function platformOf(name: string): Platform {
  if (/^(mac|iphone|ipad|ipod|ios)/i.test(name)) return 'mac'
  if (/^win/i.test(name)) return 'win'
  return 'linux'
}

export function currentPlatform(): Platform {
  if (desktop) return desktop.platform
  if (typeof navigator === 'undefined') return 'linux'
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  return platformOf(nav.userAgentData?.platform || nav.platform || '')
}

/** Marks <html data-platform="win|mac|linux"> for platform-specific styles, and sets --wco-l to the room the macOS traffic lights take (0 in browsers and elsewhere). */
export function markPlatform(root: HTMLElement = document.documentElement) {
  root.dataset.platform = currentPlatform()
  const inset = desktop?.titleBarInsetLeft ?? 0
  if (inset > 0) root.style.setProperty('--wco-l', `${inset}px`)
}

/** Electron requires hex colors; CSS tokens may use oklch. */
function toHex(color: string, ctx: CanvasRenderingContext2D): string {
  ctx.clearRect(0, 0, 1, 1)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

export function syncWindowTheme() {
  if (!desktop) return
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  let last = ''
  const send = () => {
    const css = getComputedStyle(document.documentElement)
    const dim = document.documentElement.hasAttribute('data-dim')
    const mode = themeMode(document.documentElement.dataset.themeMode ?? '', null)
    const theme = { shell: toHex(css.getPropertyValue('--shell'), ctx), symbol: dim ? '#e6e6e6' : toHex(css.getPropertyValue('--ink-1'), ctx), mode }
    const key = `${theme.shell}${theme.symbol}${mode}`
    if (key === last) return
    last = key
    desktop!.setTheme(theme)
  }
  new MutationObserver(send).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-dim', 'data-theme-mode'] })
  send()
}
