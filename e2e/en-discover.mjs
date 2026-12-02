import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { E2E_URL, isolate, resetStore } from './store.mjs'
import { routeDanbooru } from './danbooru-mock.mjs'

const BODY = 'A hair style where the hair is tied into sections forming two [[ponytail]]s.\r\n\r\nAll of the hair must be tied into two pigtails for this tag to count.\r\n\r\nh4. See also\r\n* [[two side up]]'

export async function englishDiscover(browser, checked = console.log) {
  mkdirSync('e2e/shots', { recursive: true })
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
    await isolate(context, E2E_URL, { lang: 'en' })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(E2E_URL).origin })
    const page = await context.newPage()
    await routeDanbooru(page)
    const errors = [], chineseWiki = [], wikiRequests = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    page.on('request', (r) => { if (/\/wiki\.json\.gz(?:$|\?v=)/.test(r.url())) chineseWiki.push(r.url()) })
    await page.route('https://danbooru.donmai.us/wiki_pages/**', (route) => {
      wikiRequests.push(route.request().url())
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ body: BODY, is_deleted: false }) })
    })
    await page.goto(E2E_URL)
    await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en', chipLang: 'zh', discoverList: 'b' } })
    await page.reload()
    await page.getByTestId('page-discover').click()
    await expect(page.getByTestId('discover-empty')).toHaveText('Select a category on the left')
    const region = async (name, loc, screenshot = true) => {
      await page.waitForTimeout(250)
      const text = await loc.evaluate((el) => [el.innerText, ...[el, ...el.querySelectorAll('*')].filter((n) => n.getClientRects().length).flatMap((n) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => n.getAttribute(a) ?? ''))].join('\n'))
      expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
      checked(`${theme}: ${name} has no untranslated Chinese`)
      if (screenshot) await loc.screenshot({ path: `e2e/shots/en-b4a-after-${name}-${theme}.png` })
    }
    await expect(page.getByTestId('discover-node').first()).toBeVisible()
    await region('tree', page.getByTestId('discover-tree'))
    await page.getByTestId('discover-list').click()
    await region('list-menu', page.getByRole('menu'), false)
    for (const [id, text] of [['a', 'By category'], ['b', 'By block'], ['c', 'By body part']]) await expect(page.getByTestId(`discover-list-${id}`)).toContainText(text)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    await page.waitForTimeout(250)
    const search = page.getByTestId('discover-search')
    await search.fill('twintails')
    await expect(page.getByTestId('discover-search-hit').first()).toBeVisible()
    await region('search', page.getByTestId('discover-search-results'), false)
    await search.press('Enter')
    await expect(page.getByTestId('discover-title')).toHaveText('Ponytails')
    await page.mouse.move(1590, 990)
    await region('tags', page.getByTestId('discover-catalog'))
    const row = page.locator('[data-testid="discover-row"][data-name="twintails"]').first()
    await row.hover()
    await expect(page.getByTestId('discover-wiki')).toHaveAttribute('data-state', 'ok')
    const paras = await page.evaluate(async (body) => (await window.__peImport('/src/lib/wiki.ts')).wikiLead(body), BODY)
    await expect(page.getByTestId('discover-wiki').locator('p')).toHaveText(paras)
    expect(wikiRequests.some((url) => url.endsWith('/twintails.json'))).toBe(true)
    expect(chineseWiki).toEqual([])
    checked(`${theme}: wiki paragraphs equal wikiLead(body), with no Chinese wiki request`)
    await region('wiki', page.getByTestId('discover-card'))
    await page.mouse.move(1590, 990)
    await row.locator('[data-testid="discover-plus"]').click()
    await region('cart', page.getByTestId('discover-cart'))
    await page.getByTestId('discover-cart-save').click()
    await expect(page.getByTestId('discover-save-name')).toHaveValue('Untitled')
    await region('save', page.getByTestId('discover-save'), false)
    await page.getByTestId('discover-save').getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByTestId('discover-list').click()
    await page.getByTestId('discover-list-new').click()
    const listInput = page.getByTestId('discover-list-rename-input')
    await expect(listInput).toHaveValue('Untitled list')
    await listInput.fill('Outfit ideas')
    await listInput.press('Enter')
    await page.getByTestId('discover-cart-put').click()
    await page.getByTestId('discover-put-search').fill('Hair')
    await expect(page.getByTestId('discover-put-create')).toBeVisible()
    await region('put', page.getByRole('dialog'), false)
    await expect(page.getByTestId('discover-put-summary')).toHaveText('Create “Hair” and add 1 tag')
    await page.getByTestId('discover-put-ok').click()
    await page.getByTestId('discover-node').filter({ hasText: 'Hair' }).click()
    await region('custom-list', page.getByTestId('discover-page'))
    await page.getByTestId('discover-list-menu').click()
    await region('custom-menu', page.getByRole('menu'), false)
    await page.keyboard.press('Escape')
    // Saved user names remain verbatim, even when they match built-in names.
    await page.evaluate(async () => {
      const { useLists } = await window.__peImport('/src/store/lists.ts')
      const list = useLists.getState().lists[0]
      useLists.getState().renameList(list.id, '头发')
      useLists.getState().renameNode(list.id, list.nodes[0].id, '发色')
    })
    await expect(page.getByTestId('discover-list')).toContainText('头发')
    await expect(page.getByTestId('discover-title')).toHaveText('发色')
    checked(`${theme}: user list and node names remain unchanged`)
    await page.getByTestId('discover-list').click()
    await page.getByTestId('discover-list-b').click()
    expect(chineseWiki).toEqual([])
    await page.evaluate(async () => { await (await window.__peImport('/src/i18n.ts')).setLang('zh') })
    await expect(page.getByTestId('discover-title')).toHaveText('扎发')
    await page.evaluate(async () => { await (await window.__peImport('/src/i18n.ts')).setLang('en') })
    await expect(page.getByTestId('discover-title')).toHaveText('Ponytails')
    await region('switched-tags', page.getByTestId('discover-catalog'), false)
    checked(`${theme}: mounted categories, descriptions and labels switch immediately`)
    expect(errors).toEqual([])
    checked(`${theme}: no console errors`)
    await context.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishDiscover(browser, (s) => { checks++; console.log('ok ', s) }) }
  finally { await browser.close() }
  console.log(`${checks} checks passed`)
}
