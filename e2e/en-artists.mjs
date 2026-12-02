import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { E2E_URL, isolate, resetStore } from './store.mjs'
import { routeDanbooru } from './danbooru-mock.mjs'

export async function englishArtists(browser, checked = console.log) {
  mkdirSync('e2e/shots', { recursive: true })
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
    await isolate(context, E2E_URL, { lang: 'en' })
    const page = await context.newPage()
    await routeDanbooru(page)
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(E2E_URL)
    await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en', chipLang: 'zh' } })
    await page.goto(`${E2E_URL}#/artists`)
    await page.reload()
    const region = async (name, loc, exclude = '') => {
      await page.waitForTimeout(300)
      const text = await loc.evaluate((el, exclude) => {
        const copy = el.cloneNode(true)
        if (exclude) copy.querySelectorAll(exclude).forEach((n) => n.remove())
        return [copy.innerText ?? copy.textContent, ...[copy, ...copy.querySelectorAll('*')].flatMap((n) => ['aria-label', 'title', 'placeholder'].map((a) => n.getAttribute(a) ?? ''))].join('\n')
      }, exclude)
      expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
      await loc.screenshot({ path: `e2e/shots/en-b4b-after-${name}-${theme}.png` })
      checked(`${theme}: ${name} has no untranslated Chinese`)
    }
    await expect(page.getByTestId('artist-card').first()).toBeVisible()
    await region('artists-grid', page.getByTestId('artists-page'))
    await page.getByTestId('artist-sort').click()
    await region('artists-sort', page.getByRole('menu'))
    await page.getByTestId('artist-sort-count').click()
    await page.getByTestId('artist-search').fill('dairi')
    await expect(page.getByTestId('artist-name').first()).toHaveText('dairi')
    await page.getByTestId('artist-card').first().click()
    await expect(page.getByTestId('artist-topics')).toBeVisible()
    // Danbooru aliases are original data, including native-script artist names.
    await region('artists-detail', page.getByTestId('artist-detail'), '[data-testid="artist-other-names"]')
    await page.getByTestId('artist-gallery').click()
    await region('artists-lightbox', page.getByTestId('artist-lightbox'))
    await page.keyboard.press('Escape')
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('zh'))
    await expect(page.getByTestId('artists-page').getByRole('heading', { name: '画师库' })).toBeVisible()
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('en'))
    await expect(page.getByTestId('artists-page').getByRole('heading', { name: 'Artist library' })).toBeVisible()
    await expect(page.getByTestId('artist-detail')).toContainText('Frequent subjects')
    await page.getByTestId('artist-sort').click()
    await expect(page.getByTestId('artist-sort-rep')).toHaveText('Representative post popularity')
    checked(`${theme}: mounted artist details and sorting switch languages`)
    expect(errors).toEqual([])
    checked(`${theme}: no console errors`)
    await context.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishArtists(browser, (s) => { checks++; console.log('ok', s) }) }
  finally { await browser.close() }
  console.log(`English artists: ${checks} checks passed`)
}
