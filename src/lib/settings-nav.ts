import { goToPage } from '@/lib/route'

export type SettingsPageId = 'general' | 'account' | 'gen' | 'defaults' | 'content' | 'ai' | 'library' | 'advanced' | 'about'

let pending: { page: SettingsPageId; target: string } | null = null

export function openSettings(page: SettingsPageId, target = '') {
  pending = { page, target }
  goToPage('settings')
}

/** React StrictMode calls state initializers twice; consume the target in an effect, not during initialization. */
export const pendingSettingsPage = () => pending?.page ?? null
export const pendingSettingsTarget = () => pending?.target ?? ''
export const clearSettingsPage = () => void (pending = null)
