import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { E2E_URL, isolate, resetStore } from './store.mjs'
import { routeDanbooru } from './danbooru-mock.mjs'

export async function englishGacha(browser, checked = console.log) {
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
    await page.goto(`${E2E_URL}#/gacha`)
    await page.reload()
    const region = async (name, loc, shot = true) => {
      await page.waitForTimeout(300)
      const text = await loc.evaluate((el) => [el.innerText, ...[el, ...el.querySelectorAll('*')].filter((n) => n.getClientRects().length).flatMap((n) => ['aria-label', 'title', 'placeholder'].map((a) => n.getAttribute(a) ?? ''))].join('\n'))
      expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
      if (shot) await loc.screenshot({ path: `e2e/shots/en-b4b-after-${name}-${theme}.png` })
      checked(`${theme}: ${name} has no untranslated Chinese`)
    }
    const template = (id) => page.locator(`[data-testid=gacha-template][data-tpl="tpl:${id}"]`)
    await expect(page.getByTestId('gacha-char').first()).toBeVisible()
    await region('gacha-templates', page.getByTestId('gacha-templates'))
    await region('gacha-characters', page.getByTestId('gacha-center'))
    for (const id of ['artist', 'scene', 'people']) {
      await template(id).click()
      await expect(page.getByTestId('gacha-draw').first()).toBeVisible()
      await page.getByTestId('gacha-tune-toggle').first().click()
      await region(`gacha-${id}`, page.getByTestId('gacha-center'))
    }
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('zh'))
    await expect(template('scene')).toContainText('地点 · 天气时间 · 光 · 构图镜头')
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('en'))
    await expect(template('char')).toContainText('Character')
    await region('gacha-switched', page.getByTestId('gacha-page'), false)
    const data = await page.evaluate(async () => {
      const { gachaTemplates } = await window.__peImport('/src/lib/gacha-templates.ts')
      const { sourceName } = await window.__peImport('/src/components/gacha/data.ts')
      const templates = gachaTemplates(() => [])
      return { path: templates[2].pools[0].source[0].path, custom: sourceName({ kind: 'mylist', list: 'custom', node: 'n' }, [{ id: 'custom', name: '用户名称', nodes: [{ id: 'n', title: '自定义池', tags: [], children: [] }] }]) }
    })
    expect(data.path).toBe('场景/地点')
    expect(data.custom).toBe('用户名称 / 自定义池')
    checked(`${theme}: stored paths and custom names remain unchanged`)
    // The shared scope editor is used by random blocks in the editor.
    await page.getByTestId('page-editor').click()
    await page.locator('[data-testid=lib-folder][data-folder=random]').click()
    await page.getByTestId('random-row').nth(1).click()
    await page.getByTestId('random-insert').click()
    await page.locator('[data-testid=section]').filter({ has: page.getByTestId('random-head') }).first().locator('.section-head').click({ position: { x: 160, y: 8 } })
    await expect(page.getByTestId('scope')).toBeVisible()
    await page.getByTestId('scope-source-head').first().click({ position: { x: 10, y: 10 } })
    await region('artists-scope', page.getByTestId('random-inspector'))
    await page.getByTestId('scope-algo').click()
    await region('artists-algorithm', page.getByTestId('scope-algo-menu'))
    await page.getByTestId('scope-algo-count').click()
    await expect(page.getByTestId('scope-min')).toContainText('All')
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('zh'))
    await expect(page.getByTestId('scope-min')).toContainText('全部')
    await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('en'))
    await expect(page.getByTestId('scope-min')).toContainText('All')
    await page.getByTestId('scope-add-coll').click()
    await region('artists-collection-scope', page.getByTestId('scope-coll-menu'), false)
    checked(`${theme}: post-count scope options are localized`)
    expect(errors).toEqual([])
    checked(`${theme}: no console errors`)
    await context.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishGacha(browser, (s) => { checks++; console.log('ok', s) }) }
  finally { await browser.close() }
  console.log(`English gacha: ${checks} checks passed`)
}
