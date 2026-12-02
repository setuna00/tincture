// Screenshot the keyboard focus ring on a checked and an unchecked settings switch.
// node e2e/switch-focus-shots.mjs <light|dark> <before|after>
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const tag = process.argv[3] ?? 'after'
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(context)
const page = await context.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.getByTestId('chip').first().waitFor()
await page.getByTestId('rail-settings').click()
await page.getByTestId('settings-nav-gen').click()
await page.waitForTimeout(400)

for (const id of ['set-stream', 'set-raw']) {
  const sw = page.getByTestId(id)
  const state = await sw.getAttribute('data-state')
  // A key press first so Chromium treats the programmatic focus as keyboard focus.
  await page.keyboard.press('Shift')
  await sw.focus()
  await page.waitForTimeout(250)
  const row = sw.locator('xpath=ancestor::div[contains(@class,"px-4")][1]')
  const file = `${out}/switch-focus-${state}-${theme}-${tag}.png`
  await row.screenshot({ path: file })
  console.log(file)
}
console.log(errors.length ? `console errors: ${errors.join(' | ')}` : 'no console errors')
await browser.close()
