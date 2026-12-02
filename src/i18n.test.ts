import { afterEach, expect, it } from 'vitest'
import { currentLang, i18n, resolveLang, setLang, t } from './i18n'

afterEach(() => setLang('zh'))

it.each([
  ['system', 'zh-CN', 'zh'], ['system', 'zh-TW', 'zh'], ['system', 'ZH-HK', 'zh'],
  ['system', 'en-US', 'en'], ['system', 'ja-JP', 'en'], ['zh', 'en-US', 'zh'], ['en', 'zh-CN', 'en'],
] as const)('resolves %s with system locale %s to %s', (pref, locale, expected) => {
  expect(resolveLang(pref, locale)).toBe(expected)
})

it('updates non-React translations immediately, including interpolation', async () => {
  await setLang('en')
  expect(currentLang()).toBe('en')
  expect(t('rail.pages.editor')).toBe('Editor')
  expect(t('rail.tagLanguageCurrent', { language: 'English first' })).toBe('Tag display language: English first')
  await setLang('zh')
  expect(currentLang()).toBe('zh')
  expect(t('rail.pages.editor')).toBe('编辑器')
})

it('falls back to Chinese for unavailable languages', async () => {
  await i18n.changeLanguage('fr')
  expect(t('settings.general')).toBe('通用')
})

// These calls are checked by tsc but never executed.
function checkKeys() {
  // @ts-expect-error Unknown keys must fail even when a default value is supplied.
  t('rail.missing', { defaultValue: 'Missing' })
  // @ts-expect-error Nested keys must match the Chinese resources.
  i18n.t('settings.generall')
}
void checkKeys
