import { expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'
import { routeDanbooru } from './danbooru-mock.mjs'
import { toTab } from './right-panel.mjs'

const BODY = 'Small flowers of the [[cherry tree]].\r\n\r\nThey can be pink, white, or yellow.\r\n\r\nh4. See also\r\n* [[petals]]'

export async function englishEditor(browser, checked) {
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 })
    await isolate(context, E2E_URL, { lang: 'en' })
    const page = await context.newPage()
    await routeDanbooru(page)
    const requests = [], errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()) })
    page.on('request', (r) => { if (/\/wiki\.json\.gz(?:$|\?v=)/.test(r.url())) requests.push(r.url()) })
    await page.route('https://danbooru.donmai.us/wiki_pages/**', (route) => {
      const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop())
      return route.fulfill(name === 'white_collar.json' ? { status: 404, body: '{}' } : { contentType: 'application/json', body: JSON.stringify({ body: BODY }) })
    })
    await page.goto(E2E_URL)
    await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en', chipLang: 'zh-en' } })
    await page.reload()
    await page.getByTestId('new-tab').click()
    await page.getByTestId('start-new').click()
    // Create the same bundled example used by the first-run editor, in the current language.
    await page.evaluate(async () => {
      const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
      const { sampleDoc } = await window.__peImport('/src/store/sample.ts')
      getDocStore(useTabs.getState().activeId).setState({ doc: sampleDoc() })
    })
    const region = async (name, testId) => {
      const loc = page.getByTestId(testId)
      const text = await loc.evaluate((el) => [el.innerText, ...[el, ...el.querySelectorAll('*')].filter((n) => n.getClientRects().length).flatMap((n) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => n.getAttribute(a) ?? ''))].join('\n'))
      expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
      const path = `e2e/shots/en-b2-after-${name}-${theme}.png`
      await loc.screenshot({ path })
      checked(`${theme}: editor ${name} is English`)
    }
    await expect(page.getByTestId('chip-lang')).toHaveCount(0)
    await expect(page.locator('html')).toHaveAttribute('data-chip-lang', 'en')
    await expect(page.getByTestId('chip').first().locator('.chip-zh')).toHaveCount(0)
    await region('editor', 'editor-scroll')
    const chip = (name) => page.getByTestId('chip').filter({ has: page.locator('.chip-text').getByText(name, { exact: true }) }).first()
    await chip('cherry blossoms').hover()
    await chip('cherry blossoms').click()
    const wiki = page.getByTestId('gloss-wiki')
    await expect(wiki).toHaveAttribute('data-state', 'ok')
    const paras = await page.evaluate(async (body) => (await window.__peImport('/src/lib/wiki.ts')).wikiLead(body), BODY)
    expect(await wiki.locator('p').allTextContents()).toEqual(paras)
    await expect(page.getByTestId('gloss-en-toggle')).toHaveCount(0)
    await expect(page.getByTestId('inspector-panel').locator('[data-testid$="-zh"]')).toHaveCount(0)
    await region('tag', 'inspector-panel')
    checked(`${theme}: wiki paragraphs exactly match wikiLead, without a Chinese gloss or fold`)
    await page.getByTestId('section-name').first().click()
    await region('block', 'section-inspector')
    await page.getByTestId('character-name').first().click()
    await region('character', 'character-inspector')
    const input = page.getByTestId('tag-input').first()
    await input.fill('樱花')
    await expect(page.getByTestId('tag-suggest').getByRole('option').first()).toBeVisible()
    await region('suggest', 'tag-suggest')
    await input.fill('yinghua')
    await expect(page.getByTestId('tag-suggest').getByRole('option').first()).toBeVisible()
    checked(`${theme}: Chinese and pinyin search still work`)
    await page.keyboard.press('Escape')
    await input.fill('')
    await toTab(page, 'copy')
    await expect(page.getByTestId('export-tab-zh')).toHaveCount(0)
    await region('copy', 'export-panel')
    await input.fill('white collar')
    await input.press('Shift+Enter')
    await page.keyboard.press('Escape')
    await chip('white collar').click()
    await expect(wiki).toHaveAttribute('data-state', 'missing')
    await expect(wiki).toHaveText('This tag has no wiki on Danbooru')
    await expect(page.getByTestId('gloss').getByRole('link')).toHaveAttribute('href', /white_collar$/)
    await expect(page.getByTestId('gloss').locator('[data-compound]')).toHaveCount(0)
    checked(`${theme}: missing compound wiki has only the missing message and original link`)
    for (const name of ['masterpiece', 'year 2020']) {
      if (name.startsWith('year')) { await input.fill(name); await input.press('Shift+Enter'); await page.keyboard.press('Escape') }
      await chip(name.startsWith('year') ? '2020' : name).click()
      await expect(page.getByTestId('gloss')).toHaveCount(0)
    }
    await input.fill('twintail')
    await input.press('Shift+Enter')
    await page.keyboard.press('Escape')
    await chip('twintail').click()
    await expect(page.getByTestId('gloss').getByRole('link')).toHaveAttribute('href', /twintails$/)
    expect(requests).toEqual([])
    checked(`${theme}: NAI tags have no gloss, renamed tags use the current wiki, no Chinese pack fetched`)
    const title = await page.getByTestId('doc-title').innerText()
    await page.evaluate(async () => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ uiLang: 'zh' }))
    await expect(page.getByTestId('chip-lang')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-chip-lang', 'zh-en')
    await expect(page.getByTestId('chip').first().locator('.chip-zh')).toBeVisible()
    expect(await page.getByTestId('doc-title').innerText()).toBe(title)
    checked(`${theme}: Chinese restores the saved chip language without changing document content`)
    expect(errors).toEqual([])
    await context.close()
  }
}
