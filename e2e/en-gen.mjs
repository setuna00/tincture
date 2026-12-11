import { chromium, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

export async function englishGen(browser, checked = console.log) {
  const phase = process.env.E2E_B3_BEFORE ? 'before' : 'after'
  mkdirSync('e2e/shots', { recursive: true })
  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 })
    await isolate(context, E2E_URL, { lang: 'en' })
    // Abort every real NAI request even if the existing mock misses an endpoint.
    await context.route(/novelai\.net/, (route) => route.abort())
    await context.addInitScript(() => {
      const real = window.fetch.bind(window)
      let fake = null
      window.__naiRequests = []
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!url.includes('novelai.net')) return real(input, init)
        if (!fake) {
          const mine = window.fetch
          fake = import('/scripts/try-nai-fake.js').then(() => {
            const theirs = window.fetch
            window.fetch = mine
            return theirs
          })
        }
        return (await fake)(input, init)
      }
    })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(E2E_URL)
    await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en', historyOpen: true }, nai: { state: { token: 'pst-test' }, version: 1 } })
    await page.reload()
    await page.getByTestId('new-tab').click()
    await page.getByTestId('start-new').click()
    await expect(page.getByTestId('account-status')).toHaveAttribute('data-state', 'ok')
    const region = async (name, loc, screenshot = true) => {
      await page.mouse.move(2, 990)
      await page.waitForTimeout(300)
      if (phase === 'after') {
        const text = await loc.evaluate((el) => [el.innerText, ...[el, ...el.querySelectorAll('*')].filter((n) => n.getClientRects().length).flatMap((n) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => n.getAttribute(a) ?? ''))].join('\n'))
        expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
        checked(`${theme}: ${name} has no untranslated Chinese`)
      }
      if (screenshot) await loc.screenshot({ path: `e2e/shots/en-b3-${phase}-${name}-${theme}.png` })
    }
    await page.getByTestId('gen-button').click()
    await expect(page.getByTestId('gen-image')).toBeVisible({ timeout: 30000 })
    await expect(page.getByTestId('gen-button')).not.toHaveAttribute('data-running')
    await region('panel', page.getByTestId('export-panel'))
    await region('info', page.getByTestId('version-bar'))
    await region('history', page.getByTestId('gen-history'))
    await page.getByTestId('tool-more').click()
    await region('director', page.getByTestId('tool-more-menu'))
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('tool-more-menu')).toBeHidden()
    await page.waitForTimeout(250)
    if (phase === 'after') {
      for (const action of ['enhance', 'colorize', 'emotion', 'declutter']) {
        if (action !== 'enhance') await page.getByTestId('tool-more').click()
        await page.getByTestId(`tool-${action}`).click()
        await expect(page.getByTestId('tool-confirm'), `${action}: ${errors.join('\n')}`).toBeVisible({ timeout: 5000 })
        await region(action, page.getByTestId('tool-confirm'), false)
        if (action === 'emotion') {
          await expect(page.getByTestId('tool-emotion-pick')).toHaveText('Neutral')
          await page.getByTestId('tool-emotion-pick').click()
          await region('emotions', page.getByRole('listbox'), false)
          await expect(page.getByRole('option')).toHaveCount(24)
          await page.getByRole('option', { name: 'Playful', exact: true }).click()
        }
        await page.getByTestId('tool-cancel').click()
      }
      await page.getByTestId('history-expand').click()
      await region('history-grid', page.getByTestId('history-grid'), false)
      await expect(page.getByTestId('history-grid-count')).toHaveText('· 1 image')
      await page.getByTestId('history-grid-close').click()
      await page.evaluate(async () => {
        const { setLang } = await window.__peImport('/src/i18n.ts')
        await setLang('zh')
      })
      await expect(page.getByTestId('tool-upscale')).toHaveAttribute('aria-label', /^放大( [\d,]+ Anlas)?$/)
      await page.evaluate(async () => {
        const { setLang } = await window.__peImport('/src/i18n.ts')
        await setLang('en')
      })
      await expect(page.getByTestId('tool-upscale')).toHaveAttribute('aria-label', /^Upscale( [\d,]+ Anlas)?$/)
      checked(`${theme}: mounted action labels switch languages immediately`)
      const originals = await page.evaluate(async () => {
        const { defryLabel, emotions } = await window.__peImport('/src/lib/nai-tools.ts')
        const { parseTemplate } = await window.__peImport('/src/lib/filename-template.ts')
        const { genDesc } = await window.__peImport('/src/components/gen/gen-request.ts')
        let error
        try { parseTemplate('{invalid}') } catch (e) { error = e.message }
        return { defry: Array.from({ length: 6 }, (_, i) => defryLabel(i)), emotions: emotions().map((x) => x[1]), error, one: genDesc(1), many: genDesc(2) }
      })
      expect(originals.defry).toEqual(['Normal', 'Slightly Weak', 'Weak', 'Even Weaker', 'Very Weak', 'Weakest'])
      expect(originals.emotions).toEqual(['Neutral', 'Happy', 'Sad', 'Angry', 'Scared', 'Surprised', 'Tired', 'Excited', 'Nervous', 'Thinking', 'Confused', 'Shy', 'Disgusted', 'Smug', 'Bored', 'Laughing', 'Irritated', 'Aroused', 'Embarrassed', 'Worried', 'Love', 'Determined', 'Hurt', 'Playful'])
      expect(originals.error).toBe('Unknown token “{invalid}”')
      expect(originals.one).toContain('Generate an image')
      expect(originals.many).toContain('Generate 2 images')
      checked(`${theme}: original NAI labels, filename variables and plural descriptions`)
    }
    await page.getByTestId('tool-inpaint').click()
    await region('inpaint', page.getByTestId('inpaint-editor'))
    if (phase === 'after') {
      const b = await page.getByTestId('inpaint-image').boundingBox()
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.down()
      await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2, { steps: 3 })
      await page.mouse.up()
      await page.getByTestId('mask-done').click()
      await page.getByTestId('inpaint-panel').waitFor()
      await page.waitForTimeout(300)
      await region('inpaint-panel', page.getByTestId('inpaint-panel'), false)
      await page.getByTestId('inpaint-panel-end').click()
    } else await page.keyboard.press('Escape')
    expect(errors).toEqual([])
    checked(`${theme}: no console errors`)
    await context.close()
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishGen(browser, (s) => { checks++; console.log('ok ', s) }) }
  finally { await browser.close() }
  console.log(`${checks} checks passed`)
}
