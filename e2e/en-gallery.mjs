import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { E2E_URL, isolate, resetStore } from './store.mjs'
import { seed } from './gallery-seed.mjs'

export async function englishGallery(browser, checked = console.log) {
  mkdirSync('e2e/shots', { recursive: true })
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
    await isolate(context, E2E_URL, { lang: 'en' })
    await context.route(/novelai\.net/, (route) => route.abort())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(E2E_URL)
    await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en', chipLang: 'zh', galleryStack: false, galleryNames: true } })
    await page.reload()
    await seed(page, 8)
    await page.goto(`${E2E_URL}#/gallery`)
    await page.reload()
    await expect(page.getByTestId('gallery-cell')).toHaveCount(8)
    // userLabel: nodes whose aria-label is user data (image / stack names); their text and descendants are still checked.
    const region = async (name, loc, { exclude, userLabel, screenshot = true } = {}) => {
      await page.mouse.move(2, 990)
      await page.waitForTimeout(300)
      const text = await loc.evaluate((el, { exclude, userLabel }) => {
        const nodes = [el, ...el.querySelectorAll('*')].filter((n) => n.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && (!exclude || !n.closest(exclude)))
        return nodes.flatMap((n) => [
          ...[...n.childNodes].filter((c) => c.nodeType === Node.TEXT_NODE).map((c) => c.textContent),
          ...['aria-label', 'title', 'placeholder', 'alt'].filter((a) => !(a === 'aria-label' && userLabel && n.matches(userLabel))).map((a) => n.getAttribute(a) ?? ''),
        ]).join('\n')
      }, { exclude, userLabel })
      expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
      checked(`${theme}: ${name} has no untranslated Chinese`)
      if (screenshot) await loc.screenshot({ path: `e2e/shots/en-b3b-after-${name}-${theme}.png` })
    }
    const language = (lang) => page.evaluate(async (lang) => (await window.__peImport('/src/i18n.ts')).setLang(lang), lang)
    await expect(page.getByTestId('gallery-count')).toHaveText('8 images')
    await region('gallery-header', page.getByTestId('gallery-header'))
    // Fixture document names are user data. Only their label spans are excluded.
    await region('gallery-nav', page.getByTestId('gallery-nav'), { exclude: '[data-scope^="doc:"] .flex-1' })
    // Cells and stacks are listbox options named after the image (user data, never translated).
    await region('gallery-grid', page.getByTestId('gallery-grid'), { exclude: '[data-testid="gallery-caption"]', userLabel: '[role="option"]' })
    await page.getByTestId('gallery-sort').click()
    await region('sort', page.getByTestId('gallery-sort-menu'), { screenshot: false })
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('gallery-sort-menu')).toBeHidden()
    await page.waitForTimeout(250)
    await page.getByTestId('gallery-view-button').click()
    await expect(page.getByTestId('gallery-view-pop')).toBeVisible()
    await region('view', page.getByTestId('gallery-view-pop'), { screenshot: false })
    await page.getByTestId('gallery-view-button').click()
    await expect(page.getByTestId('gallery-view-pop')).toBeHidden()
    await page.waitForTimeout(250)
    await page.getByTestId('gallery-cell').first().click()
    // Saved image/document names are not localized; prompt content is original user/tag data.
    const detailExclude = '[data-testid="gallery-detail-title"], [data-testid="gallery-detail-sub"] > span:first-child'
    await region('gallery-detail', page.getByTestId('gallery-detail'), { exclude: detailExclude })
    await page.getByTestId('gallery-cell').first().dblclick()
    await expect(page.getByTestId('gallery-viewer')).toBeVisible()
    await region('viewer', page.getByTestId('gallery-page').locator(':scope > section'))
    await region('viewer-bar', page.getByTestId('gallery-viewer-bar'), { screenshot: false })
    await page.getByTestId('gallery-viewer-back').click()
    await page.keyboard.press('Delete')
    await region('trash-confirm', page.getByTestId('confirm-dialog'))
    await page.getByTestId('confirm-ok').click()
    await page.locator('[data-testid="gallery-scope"][data-scope="trash"]').click()
    await expect(page.getByTestId('gallery-count')).toHaveText('1 image')
    await page.getByTestId('gallery-empty-trash').click()
    await region('purge-confirm', page.getByTestId('confirm-dialog'), { screenshot: false })
    await page.keyboard.press('Escape')
    await language('zh')
    await expect(page.getByTestId('gallery-count')).toHaveText('1 张')
    await language('en')
    await expect(page.getByTestId('gallery-count')).toHaveText('1 image')
    await expect(page.getByTestId('gallery-sort')).toContainText('Generation time')
    checked(`${theme}: mounted gallery labels and image plurals switch immediately`)
    const fixture = await page.evaluate(async () => {
      const { useLibrary } = await window.__peImport('/src/store/library.ts')
      const { parsePrompt, toChip } = await window.__peImport('/src/lib/nai.ts')
      const chips = parsePrompt('smile, blue eyes').map(toChip)
      const block = useLibrary.getState().saveSectionTemplate({ name: '用户区块', folder: '', color: 'sky', chips })
      const char = useLibrary.getState().saveCharacterTemplate({ name: '用户角色', gender: 'female', color: 'pink', prompt: [], uc: [] })
      return { block: block.id, char: char.id }
    })
    await page.getByTestId('page-library').click()
    await expect(page.getByTestId('lib-list')).toBeVisible()
    // The template names and favorite/selection labels containing those names are user data.
    const itemExclude = '[data-testid="lib-item-name"], [data-testid="lib-star"], [data-testid="lib-item-check"]'
    await region('library-list', page.getByTestId('lib-list'), { exclude: itemExclude })
    await region('library-tree', page.getByTestId('lib-tree'), { screenshot: false })
    await page.getByTestId('lib-item').first().click()
    await region('library-detail', page.getByTestId('lib-detail'), { exclude: '[data-testid="lib-detail-name"]' })
    await expect(page.getByTestId('lib-detail')).toContainText('Root folder')
    await expect(page.getByTestId('lib-list')).toContainText('smile, blue eyes')
    await language('zh')
    await expect(page.getByTestId('lib-title')).toHaveText('区块模板')
    await language('en')
    await expect(page.getByTestId('lib-title')).toHaveText('Block template')
    await page.locator('[data-testid="lib-node"][data-node="c:"]').click()
    await page.getByTestId('lib-item').first().click()
    await expect(page.getByTestId('lib-detail')).toContainText('No associated work')
    await region('character-detail', page.getByTestId('lib-detail'), { exclude: '[data-testid="lib-detail-name"]', screenshot: false })
    checked(`${theme}: original tag names and built-in folder/work labels follow UI language`)
    const cardResult = await page.evaluate(async ({ block }) => {
      const { useLibrary } = await window.__peImport('/src/store/library.ts')
      const { cardTemplate, cardJson, cardPng, parseCard } = await window.__peImport('/src/lib/template-card.ts')
      const { openCardImport } = await window.__peImport('/src/store/template-card.ts')
      const { setLang } = await window.__peImport('/src/i18n.ts')
      const template = useLibrary.getState().sectionTemplates.find((t) => t.id === block)
      const card = { kind: 'section', template: { ...cardTemplate('section', template), name: '用户导入卡' } }
      const text = cardJson(card)
      const drawn = []
      const original = CanvasRenderingContext2D.prototype.fillText
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) { drawn.push(text); return original.call(this, text, ...args) }
      let png
      try {
        png = await cardPng(card)
        // Character cards also draw block labels, negative/disabled markers and the overflow count.
        const blocks = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, name: '', color: 'sky', muted: i === 0, chips: [] }))
        await cardPng({ kind: 'character', template: { name: '用户导入卡', color: 'sky', gender: 'female', prompt: [], uc: blocks } })
      } finally { CanvasRenderingContext2D.prototype.fillText = original }
      await setLang('zh')
      const chinese = cardJson(card)
      await setLang('en')
      openCardImport(new File([png], 'template.png', { type: 'image/png' }), text)
      return { drawn, unchanged: text === chinese, version: JSON.parse(text).version, parsedName: parseCard(text).template.name }
    }, fixture)
    expect(cardResult.unchanged).toBe(true)
    expect(cardResult.version).toBe(1)
    expect(cardResult.parsedName).toBe('用户导入卡')
    // The saved title and its cover initial are user data; other text is UI copy or original tags.
    expect(cardResult.drawn.filter((s) => !['用户导入卡', '用'].includes(s)).join('\n')).not.toMatch(/\p{Script=Han}/u)
    checked(`${theme}: template card drawing is English; version 1 JSON and Chinese names are unchanged`)
    await region('card-import', page.getByTestId('card-import'), { exclude: '[data-testid="lib-detail-name"]' })
    await page.getByTestId('card-import-submit').click()
    const saved = await page.evaluate(async () => {
      const { useLibrary } = await window.__peImport('/src/store/library.ts')
      const { usePrefs } = await window.__peImport('/src/store/prefs.ts')
      return { names: useLibrary.getState().sectionTemplates.map((t) => t.name), chipLang: usePrefs.getState().chipLang }
    })
    expect(saved.names).toEqual(expect.arrayContaining(['用户区块', '用户导入卡']))
    expect(saved.chipLang).toBe('zh')
    checked(`${theme}: importing preserves user data and the saved tag language preference`)
    expect(errors).toEqual([])
    checked(`${theme}: no console errors`)
    await context.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishGallery(browser, (s) => { checks++; console.log('ok ', s) }) }
  finally { await browser.close() }
  console.log(`${checks} checks passed`)
}
