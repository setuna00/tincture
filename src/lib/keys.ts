import { currentPlatform } from './desktop'

/** macOS keyboards print ⌘ / ⌥ where Windows and Linux print Ctrl / Alt; UI text uses these, and locale strings get them as {{mod}} / {{alt}}. */
export const isMac = currentPlatform() === 'mac'
export const MOD = isMac ? '⌘' : 'Ctrl'
export const ALT = isMac ? '⌥' : 'Alt'

/** The Mac "delete" key sends Backspace, so delete shortcuts that only listen to Delete also take Backspace there. */
export const DELETE_KEYS = isMac ? ['delete', 'backspace'] : ['delete']

/** Ctrl+wheel zooms; on macOS ⌘+wheel does too (trackpad pinch already arrives with ctrlKey). */
export const zoomWheel = (e: { ctrlKey: boolean; metaKey: boolean }) => e.ctrlKey || (isMac && e.metaKey)
