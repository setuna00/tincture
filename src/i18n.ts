import zhAi from './locales/zh/ai.json'
import enAi from './locales/en/ai.json'
import zhArtists from './locales/zh/artists.json'
import enArtists from './locales/en/artists.json'
import zhGacha from './locales/zh/gacha.json'
import enGacha from './locales/en/gacha.json'
import zhDiscover from './locales/zh/discover.json'
import enDiscover from './locales/en/discover.json'
import zhGallery from './locales/zh/gallery.json'
import enGallery from './locales/en/gallery.json'
import zhLibrary from './locales/zh/library.json'
import enLibrary from './locales/en/library.json'
import zhGen from './locales/zh/gen.json'
import enGen from './locales/en/gen.json'
import zhEditor from './locales/zh/editor.json'
import enEditor from './locales/en/editor.json'
import zhStorage from './locales/zh/storage.json'
import enStorage from './locales/en/storage.json'
import zhDataDates from './locales/zh/dataDates.json'
import enDataDates from './locales/en/dataDates.json'
import zhBoot from './locales/zh/boot.json'
import enBoot from './locales/en/boot.json'
import zhShell from './locales/zh/shell.json'
import enShell from './locales/en/shell.json'
import zhStart from './locales/zh/start.json'
import enStart from './locales/en/start.json'
import zhParameters from './locales/zh/parameters.json'
import enParameters from './locales/en/parameters.json'
import zhCommon from './locales/zh/common.json'
import enCommon from './locales/en/common.json'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { desktop } from './lib/desktop'
import { ALT, MOD } from './lib/keys'
import zhRail from './locales/zh/rail.json'
import zhSettings from './locales/zh/settings.json'
import enRail from './locales/en/rail.json'
import enSettings from './locales/en/settings.json'

const zh = { ai: zhAi, artists: zhArtists, gacha: zhGacha, discover: zhDiscover, gallery: zhGallery, library: zhLibrary, gen: zhGen, editor: zhEditor, storage: zhStorage, dataDates: zhDataDates, boot: zhBoot, shell: zhShell, start: zhStart, parameters: zhParameters, common: zhCommon, rail: zhRail, settings: zhSettings }
const en = { ai: enAi, artists: enArtists, gacha: enGacha, discover: enDiscover, gallery: enGallery, library: enLibrary, gen: enGen, editor: enEditor, storage: enStorage, dataDates: enDataDates, boot: enBoot, shell: enShell, start: enStart, parameters: enParameters, common: enCommon, rail: enRail, settings: enSettings }

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    returnNull: false
    strictKeyChecks: true
    resources: { translation: typeof zh }
    defaultVariables: { mod: string; alt: string }
  }
}

export type Lang = 'zh' | 'en'
export type UiLang = 'system' | Lang

// Bundled resources initialize synchronously; boot applies hydrated preferences before rendering.
void i18n.use(initReactI18next).init({
  resources: { zh: { translation: zh }, en: { translation: en } },
  defaultNS: 'translation',
  lng: 'zh',
  fallbackLng: 'zh',
  supportedLngs: ['zh', 'en'],
  initAsync: false,
  returnNull: false,
  // {{mod}} / {{alt}} in locale strings read Ctrl / Alt, or ⌘ / ⌥ on macOS.
  interpolation: { escapeValue: false, defaultVariables: { mod: MOD, alt: ALT } },
})

export { i18n }
export const t = i18n.t.bind(i18n)
export const currentLang = (): Lang => i18n.resolvedLanguage === 'en' ? 'en' : 'zh'

/** Keep the saved preference intact while English UI always displays original tag names. */
export function effectiveChipLang<T extends 'en-zh' | 'zh-en' | 'en' | 'zh'>(saved: T): T | 'en' {
  return currentLang() === 'en' ? 'en' : saved
}

export function resolveLang(pref: UiLang, systemLanguage = navigator.language): Lang {
  return pref === 'zh' || pref === 'en' ? pref : systemLanguage.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export function setLang(lang: Lang) {
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  desktop?.setLanguage(lang)
  return i18n.changeLanguage(lang)
}
