// macOS window chrome, application menu and shortcuts; Windows and Linux keep the frameless window with the
// overlay buttons in the top right and no application menu.
import type { BrowserWindowConstructorOptions, Input, MenuItemConstructorOptions } from 'electron'
import { TEXT, type Lang } from './language.ts'

/** Height of the page's top row (tab row, pane headers); the window buttons sit in it. */
export const BAR_H = 36

/**
 * The traffic lights' native frames are 14×16 with 6 between them (circles 12 wide, 20 apart; read from the native buttons by
 * Electron's window_buttons_proxy.mm). trafficLightPosition.x is the close button's left edge; y is the gap above the buttons, which
 * Electron centres in a container 16 + 2y high, so y = (36 − 16) / 2 centres them in the top row.
 */
const LIGHT = { width: 14, height: 16, gap: 6 }
export const TRAFFIC_LIGHT = { x: 12, y: (BAR_H - LIGHT.height) / 2 }

/** Page space left of the content in the top row: the traffic lights plus the same margin on their right as on their left. */
export function titleBarInsetLeft(platform: NodeJS.Platform): number {
  if (platform !== 'darwin') return 0
  return TRAFFIC_LIGHT.x + 3 * LIGHT.width + 2 * LIGHT.gap + TRAFFIC_LIGHT.x
}

/** The overlay (Window Controls Overlay) exists only on Windows and Linux; macOS draws the traffic lights. */
export function windowChrome(platform: NodeJS.Platform, symbolColor: string): BrowserWindowConstructorOptions {
  if (platform === 'darwin') return { titleBarStyle: 'hidden', trafficLightPosition: TRAFFIC_LIGHT }
  return { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor, height: BAR_H } }
}

const MENU_TEXT = {
  zh: { about: (n: string) => `关于 ${n}`, hide: (n: string) => `隐藏 ${n}`, hideOthers: '隐藏其他', unhide: '全部显示', quit: (n: string) => `退出 ${n}`, edit: '编辑', undo: '撤销', redo: '重做', window: '窗口', minimize: '最小化', zoom: '缩放' },
  en: { about: (n: string) => `About ${n}`, hide: (n: string) => `Hide ${n}`, hideOthers: 'Hide Others', unhide: 'Show All', quit: (n: string) => `Quit ${n}`, edit: 'Edit', undo: 'Undo', redo: 'Redo', window: 'Window', minimize: 'Minimize', zoom: 'Zoom' },
}

/**
 * Without an Edit menu macOS has no ⌘C / ⌘V / ⌘Z in text fields, and without the app menu no ⌘Q / ⌘H.
 * Command-key presses reach the page first (Chromium's RenderWidgetHostViewCocoa performKeyEquivalent:) and come back to this menu
 * only when the page does not preventDefault, so the editor's own ⌘Z (zundo) still wins outside text fields.
 * Quit calls app.quit(), which emits before-quit and then closes the window through the normal close flow.
 * No reload or developer tools: they would bypass the app's shortcut handling as Electron's default menu does.
 */
export function appMenuTemplate(lang: Lang, appName: string): MenuItemConstructorOptions[] {
  const t = MENU_TEXT[lang]
  const c = TEXT[lang]
  return [
    {
      label: appName,
      submenu: [
        { role: 'about', label: t.about(appName) },
        { type: 'separator' },
        { role: 'hide', label: t.hide(appName) },
        { role: 'hideOthers', label: t.hideOthers },
        { role: 'unhide', label: t.unhide },
        { type: 'separator' },
        { role: 'quit', label: t.quit(appName) },
      ],
    },
    {
      label: t.edit,
      submenu: [
        { role: 'undo', label: t.undo },
        { role: 'redo', label: t.redo },
        { type: 'separator' },
        { role: 'cut', label: c.cut },
        { role: 'copy', label: c.copy },
        { role: 'paste', label: c.paste },
        { role: 'selectAll', label: c.selectAll },
      ],
    },
    {
      label: t.window,
      submenu: [
        { role: 'minimize', label: t.minimize },
        { role: 'zoom', label: t.zoom },
      ],
    },
  ]
}

/** Development-only shortcuts: F12 / mod+Shift+I toggles developer tools, mod+R reloads; mod is ⌘ on macOS, Ctrl elsewhere. */
export function devShortcut(input: Pick<Input, 'type' | 'key' | 'control' | 'meta' | 'shift'>, platform: NodeJS.Platform): 'devtools' | 'reload' | null {
  if (input.type !== 'keyDown') return null
  const mod = platform === 'darwin' ? input.meta : input.control
  const key = input.key.toLowerCase()
  if (input.key === 'F12' || (mod && input.shift && key === 'i')) return 'devtools'
  if (mod && key === 'r') return 'reload'
  return null
}
