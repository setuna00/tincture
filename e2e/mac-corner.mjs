// Shoots each page's top-left corner. `mac` fakes macOS: navigator reports MacIntel, --wco-l is forced to 78px and three
// fake traffic lights sit in the 36px tab row. `win` shoots the same pages unchanged, for before/after comparison.
// Usage: node e2e/mac-corner.mjs <light|dark> <prefix> <mac|win> [width]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { routeDanbooru } from './danbooru-mock.mjs'
import { seed } from './gallery-seed.mjs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'corner'
const platform = process.argv[4] ?? 'mac'
const width = Number(process.argv[5] ?? 1440)
const height = 900
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })
const mac = platform === 'mac'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 })
await isolate(context)
await context.route(/novelai\.net/, (route) => route.abort())
if (mac) {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' })
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: 'macOS' }) })
    const fake = () => {
      if (!document.head || !document.body) return
      const style = document.createElement('style')
      style.textContent = ':root{--wco-l:78px!important}#fake-lights{position:fixed;top:12px;left:14px;z-index:2147483647;display:flex;gap:8px;pointer-events:none}#fake-lights i{width:12px;height:12px;border-radius:50%;box-shadow:inset 0 0 0 .5px #0003}'
      document.head.append(style)
      const lights = document.createElement('div')
      lights.id = 'fake-lights'
      lights.innerHTML = '<i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>'
      document.body.append(lights)
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fake)
    else fake()
  })
}
const page = await context.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/novelai\.net|Failed to load resource/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await routeDanbooru(page)

await page.goto(E2E_URL + 'favicon.svg')
await resetStore(page, { theme, prefs: { galleryStack: false } })
await page.goto(E2E_URL)
await page.getByTestId('tab-row').waitFor()
await seed(page, 6)
await page.reload()
await page.getByTestId('tab-row').waitFor()
await page.waitForTimeout(500)

const suffix = `${theme}${width === 1440 ? '' : '-' + width}`
const shot = async (name, { full = !mac } = {}) => {
  await page.mouse.move(width - 4, height - 4)
  await page.waitForTimeout(450)
  const file = `${out}/${prefix}-${platform}-${name}-${suffix}.png`
  await page.screenshot({ path: file, clip: full ? undefined : { x: 0, y: 0, width: 560, height: 140 } })
  console.log('shot', file)
}
const go = async (id) => {
  await page.getByTestId(id === 'settings' ? 'rail-settings' : `page-${id}`).click()
  await page.waitForTimeout(600)
}

if (mac) {
  console.log('platform', await page.evaluate(() => document.documentElement.dataset.platform))
}
await shot('editor')
await page.getByTestId('new-tab').click()
await page.waitForTimeout(400)
await shot('start')

await go('gallery')
await shot('gallery')
await page.getByTestId('gallery-cell').first().dblclick().catch(() => {})
await page.getByTestId('gallery-viewer').waitFor({ timeout: 3000 }).catch(() => {})
await shot('gallery-viewer')
await page.keyboard.press('Escape')
const setPrefs = (p) => page.evaluate(async (p) => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set(p), p)
await setPrefs({ galleryLeftOpen: false })
await shot('gallery-collapsed')
await setPrefs({ galleryLeftOpen: true })

await go('discover')
await shot('discover')
await go('gacha')
await shot('gacha')
await go('artists')
await page.getByTestId('artist-card').first().waitFor()
await shot('artists')
await page.getByTestId('artist-card').first().click()
await page.getByTestId('artist-detail').waitFor()
await page.waitForTimeout(500)
await page.getByTestId('artist-gallery').click()
await page.getByTestId('artist-lightbox').waitFor()
await shot('artists-lightbox', { full: true })
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await go('library')
await shot('library')
await go('playground')
await shot('playground')
await go('settings')
await shot('settings')

console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors')
await browser.close()
