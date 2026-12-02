import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { openParams, closeParams } from './right-panel.mjs'
import { E2E_URL, isolate, resetStore, settled, stored } from './store.mjs'
import { englishEditor } from './en-editor.mjs'
import { englishGen } from './en-gen.mjs'
import { englishGallery } from './en-gallery.mjs'
import { englishDiscover } from './en-discover.mjs'
import { englishArtists } from './en-artists.mjs'
import { englishGacha } from './en-gacha.mjs'
import { englishAi } from './en-ai.mjs'

// Extend this list as each localization batch lands. Native language names are intentional.
const regions = [
  { name: 'rail', testId: 'app-rail' },
  { name: 'general-nav', testId: 'settings-nav-general' },
  { name: 'general', testId: 'general-settings', exclude: '[data-testid="set-ui-lang-zh"]' },
  { name: 'settings-nav', testId: 'settings-nav', batch: 1 },
  ...['account', 'gen', 'defaults', 'content', 'ai', 'library', 'advanced', 'about'].map((page) => ({ name: page, testId: 'app-settings', page, batch: 1 })),
  { name: 'start', testId: 'start-page', batch: 1 },
  { name: 'parameters', testId: 'settings-page', batch: 1 },
  // Existing document titles are user data and are not translated when switching languages.
  { name: 'tabs', testId: 'tab-row', exclude: '[data-testid="tab-title"]', batch: 1 },
  { name: 'status', testId: 'status-bar', batch: 1 },
]
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })
let checks = 0
const checked = (message) => { checks++; console.log('ok  ', message) }
const browser = await chromium.launch()
try {
  if (!process.env.E2E_B2_ONLY) await englishAi(browser, checked)
  if (!process.env.E2E_B2_ONLY) await englishArtists(browser, checked)
  if (!process.env.E2E_B2_ONLY) await englishGacha(browser, checked)
  if (!process.env.E2E_B2_ONLY) await englishDiscover(browser, checked)
  if (!process.env.E2E_B2_ONLY) await englishGallery(browser, checked)
  if (!process.env.E2E_B2_ONLY) await englishGen(browser, checked)
  await englishEditor(browser, checked)
  if (!process.env.E2E_B2_ONLY) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
    await isolate(context, E2E_URL, { lang: 'en' })
    await context.addInitScript(() => {
      window.__firstRail = null
      const observer = new MutationObserver(() => {
        const editor = document.querySelector('[data-testid="page-editor"]')
        if (!editor) return
        window.__firstRail = { label: editor.getAttribute('aria-label'), lang: document.documentElement.lang }
        observer.disconnect()
      })
      observer.observe(document, { childList: true, subtree: true })
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(E2E_URL)
    // Keep localized shell checks independent of the Chinese example documents and templates.
    await resetStore(page, { theme, seed: 'none' })
    await page.reload()
    await expect(page.getByTestId('page-editor')).toHaveAttribute('aria-label', 'Editor', { timeout: 30_000 })
    expect(await page.evaluate(() => window.__firstRail)).toEqual({ label: 'Editor', lang: 'en' })
    checked(`${theme}: system English applies before the first rendered rail`)
    expect(await page.evaluate(() => ({ language: navigator.language, languages: navigator.languages }))).toEqual({ language: 'en-US', languages: ['en-US'] })
    checked(`${theme}: isolated browser language is English`)

    await page.getByTestId('rail-settings').click()
    await expect(page.getByTestId('app-settings')).toHaveAttribute('data-page', 'account')
    checked(`${theme}: settings still opens on the account page`)
    await page.getByTestId('settings-nav-general').click()
    await expect(page.getByTestId('general-settings').locator('h1')).toHaveText('General')
    await expect(page.getByTestId('set-ui-lang-en')).toHaveAttribute('aria-selected', 'true')
    checked(`${theme}: system language selects English without an extra option`)
    expect(await page.getByTestId('set-ui-lang').getByRole('tab').allTextContents()).toEqual(['中文', 'English'])
    checked(`${theme}: language names remain native`)

    for (const region of regions) {
      if (region.page) await page.getByTestId(`settings-nav-${region.page}`).click()
      if (region.name === 'start') {
        await page.getByTestId('page-editor').click()
        await page.getByTestId('new-tab').click()
        await expect(page.getByTestId('tab-title').last()).toHaveText('New tab')
      }
      if (region.name === 'parameters') {
        await page.getByTestId('start-new').click()
        await page.evaluate(async () => {
          const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
          getDocStore(useTabs.getState().activeId).getState().addCharacter('female')
        })
        await openParams(page)
      }
      const text = await page.getByTestId(region.testId).evaluate((el, exclude) => {
        const copy = el.cloneNode(true)
        if (exclude) copy.querySelectorAll(exclude).forEach((node) => node.remove())
        return [copy.textContent, ...[copy, ...copy.querySelectorAll('*')].flatMap((node) =>
          ['aria-label', 'title', 'placeholder', 'alt'].map((attr) => node.getAttribute(attr) ?? ''))].join('\n')
      }, region.exclude)
      expect(text).not.toMatch(/\p{Script=Han}/u)
      checked(`${theme}: ${region.name} has no untranslated Chinese`)
      if (region.batch === 1) {
        const tall = region.name === 'ai' || region.name === 'parameters'
        if (tall) await page.setViewportSize({ width: 1440, height: 1400 })
        await page.getByTestId(region.testId).screenshot({ path: `${out}/en-b1-after-${region.name}-${theme}.png` })
        if (tall) await page.setViewportSize({ width: 1440, height: 900 })
      }
      if (region.name === 'parameters') await closeParams(page)
    }

    await page.getByTestId('rail-settings').click()
    await page.getByTestId('settings-nav-general').click()

    await page.getByTestId('page-editor').hover()
    await expect(page.getByRole('tooltip')).toHaveText('Editor')
    checked(`${theme}: rail hover is translated`)
    await expect(page.getByTestId('chip-lang')).toHaveCount(0)
    checked(`${theme}: tag language menu is hidden in English`)
    await page.mouse.move(700, 800)
    await page.waitForTimeout(350)
    for (const [name, testId] of [['rail', 'app-rail'], ['settings', 'settings-page'], ['general', 'general-settings']]) {
      const file = `${out}/en-b0-after-${name}-${theme}.png`
      await page.getByTestId(testId).screenshot({ path: file })
    }

    await page.getByTestId('settings-nav-content').click()
    await page.getByTestId('set-more-genders').click()
    await expect(page.getByTestId('gender-list')).not.toContainText(/\p{Script=Han}/u)
    await page.getByTestId('add-custom-gender').click()
    await expect(page.getByTestId('gender-custom-base')).toHaveText('FemaleMaleOther')
    checked(`${theme}: gender presets use original tags and NAI gender names`)

    await page.getByTestId('settings-nav-gen').click()
    await page.getByTestId('set-filename-on').click()
    await page.getByTestId('set-filename').fill('{prompt|unknown}')
    await expect(page.getByTestId('filename-preview')).toHaveText('Unknown filter “unknown”')
    await page.getByTestId('set-filename').fill('{name}')
    await expect(page.getByTestId('filename-preview')).toContainText('Girl under cherry blossoms')
    checked(`${theme}: filename samples and validation are translated`)

    await page.getByTestId('settings-nav-ai').click()
    await page.getByTestId('ai-add-service').click()
    await page.getByTestId('ai-service-preset').click()
    await expect(page.getByRole('listbox')).not.toContainText(/\p{Script=Han}/u)
    await page.keyboard.press('Escape')
    await page.getByTestId('ai-add-rule').click()
    await expect(page.getByTestId('ai-rule-name')).toHaveAttribute('placeholder', 'e.g. Keep artists')
    checked(`${theme}: AI service menu and rule editor are translated`)

    await page.getByTestId('settings-nav-library').click()
    await page.getByTestId('library-change').click()
    await page.getByTestId('library-input').fill('relative-path')
    const badFolder = page.waitForResponse((r) => r.url().endsWith('/api/library') && r.request().method() === 'POST')
    await page.getByTestId('library-apply').click()
    expect((await (await badFolder).json()).code).toBe('LIBRARY_PATH_REQUIRED')
    await expect(page.getByTestId('library-hint')).toHaveText('Enter an absolute path')
    checked(`${theme}: server folder errors use stable codes and translated text`)

    await page.getByTestId('settings-nav-defaults').click()
    await page.getByTestId('set-scale').locator('[data-hint]').hover()
    await expect(page.getByRole('tooltip')).toHaveText('How closely the image follows the prompt; higher values follow it more closely')
    checked(`${theme}: parameter tooltips use the current language`)
    await page.mouse.move(700, 800)
    await page.getByTestId('settings-nav-general').click()
    await page.evaluate(() => { window.__languageMarker = 'no-reload' })
    await page.getByTestId('set-ui-lang-zh').click()
    await expect(page.getByTestId('page-editor')).toHaveAttribute('aria-label', '编辑器')
    await expect(page.getByTestId('general-settings').locator('h1')).toHaveText('通用')
    expect(await page.evaluate(() => window.__languageMarker)).toBe('no-reload')
    expect(await page.locator('html').getAttribute('lang')).toBe('zh-CN')
    checked(`${theme}: switching to Chinese updates the rail, page and document without reload`)
    await settled(page)
    expect(JSON.parse(await stored(page, 'pe:prefs')).state.uiLang).toBe('zh')
    checked(`${theme}: explicit Chinese preference is persisted`)
    await page.mouse.move(700, 800)
    await page.waitForTimeout(250)
    const zhFile = `${out}/en-b0-after-general-zh-${theme}.png`
    await page.getByTestId('general-settings').screenshot({ path: zhFile })

    await page.getByTestId('settings-nav-defaults').click()
    await expect(page.getByTestId('settings-model')).toContainText('模型')
    await page.getByTestId('settings-nav-about').click()
    await expect(page.getByTestId('data-dates')).toContainText('中文名')
    checked(`${theme}: parameter and data-date labels switch back without reload`)
    await page.getByTestId('settings-nav-general').click()
    await page.reload()
    await expect(page.getByTestId('page-editor')).toHaveAttribute('aria-label', '编辑器')
    expect(await page.evaluate(() => window.__firstRail)).toEqual({ label: '编辑器', lang: 'zh-CN' })
    checked(`${theme}: persisted preference overrides English system language before the first frame`)
    await page.getByTestId('settings-nav-general').click()
    await page.getByTestId('set-ui-lang-zh').focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('page-editor')).toHaveAttribute('aria-label', 'Editor')
    checked(`${theme}: keyboard switching works in the existing segmented control`)
    await settled(page)
    expect(JSON.parse(await stored(page, 'pe:prefs')).state.uiLang).toBe('en')
    checked(`${theme}: English preference is persisted`)

    await page.setViewportSize({ width: 700, height: 800 })
    await page.getByTestId('settings-nav-general').hover()
    await expect(page.getByRole('tooltip')).toHaveText('General')
    expect(await page.getByTestId('general-settings').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    checked(`${theme}: narrow layout fits and General tooltip is translated`)
    await page.mouse.move(600, 700)
    await page.waitForTimeout(350)
    const narrowFile = `${out}/en-b0-after-general-narrow-${theme}.png`
    await page.getByTestId('settings-page').screenshot({ path: narrowFile })
    expect(errors.filter((error) => !error.includes('400 (Bad Request)'))).toEqual([])
    checked(`${theme}: no console or page errors`)
    await context.close()
  }
  const bootContext = await browser.newContext()
  await isolate(bootContext, E2E_URL, { lang: 'en' })
  await bootContext.route('**/api/bootstrap', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'LIBRARY_LOCKED', message: '图库文件夹已被另一个窗口使用', dir: 'C:/test-library' }) }))
  const bootPage = await bootContext.newPage()
  await bootPage.goto(E2E_URL)
  await expect(bootPage.getByTestId('boot-error')).toContainText('The library folder is in use by another window')
  await bootPage.evaluate(() => localStorage.setItem('pe:prefs', JSON.stringify({ state: { uiLang: 'zh' } })))
  await bootPage.reload()
  await expect(bootPage.getByTestId('boot-error')).toContainText('图库文件夹已被另一个窗口使用')
  checked('boot errors respect system language and cached explicit preferences')
  await bootContext.close()
  }
  console.log(`PASS ${checks} checks`)
} finally {
  await browser.close()
}
