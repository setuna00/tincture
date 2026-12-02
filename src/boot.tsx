import { t as tr } from '@/i18n'
// Import stores only after acquiring the app lock so they cannot read stale data or overwrite another page.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import App from './App.tsx'
import { resolveLang, setLang } from './i18n'
import { loadCharWorks } from './lib/char-works'
import { initTagDb, setNsfwLevel } from './lib/tagdb'
import { gcTemplateImages } from './lib/template-images'
import { applyTokenOverrides, loadTokenOverrides } from './lib/token-overrides'
import { dedupeSavedNames } from './store/dedupe-names'
import { useLibrary } from './store/library'
import { applyPrefsToRoot, NSFW_MAX_LEVEL, usePrefs } from './store/prefs'

applyTokenOverrides(loadTokenOverrides())
applyPrefsToRoot(usePrefs.getState())
const languageReady = setLang(resolveLang(usePrefs.getState().uiLang))
usePrefs.subscribe((p, prev) => {
  if (p.uiLang !== prev.uiLang) void setLang(resolveLang(p.uiLang))
})
usePrefs.subscribe((p) => applyPrefsToRoot(p))
setNsfwLevel(NSFW_MAX_LEVEL[usePrefs.getState().nsfw])
usePrefs.subscribe((p) => setNsfwLevel(NSFW_MAX_LEVEL[p.nsfw]))
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyPrefsToRoot(usePrefs.getState()))
new MutationObserver(() => applyPrefsToRoot(usePrefs.getState())).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ['data-theme'],
})

const renamed = dedupeSavedNames()

export const ready = Promise.all([initTagDb(), languageReady]).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  setTimeout(() => void loadCharWorks(), 0)
  if (renamed) setTimeout(() => toast(tr('boot.duplicateNamesNumbered', { count: renamed })), 300)
})

const templateImageKeys = () => {
  const lib = useLibrary.getState()
  return [...lib.sectionTemplates, ...lib.characterTemplates].flatMap((t) => (t.imageKey ? [t.imageKey] : []))
}
const imagesAtStart = templateImageKeys()
setTimeout(() => void gcTemplateImages(imagesAtStart, templateImageKeys), 3000)
