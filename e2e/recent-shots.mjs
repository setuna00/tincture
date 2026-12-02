// Shots of the start page's 最近关闭 grid: one saved-and-unchanged doc closed, one closed with unsaved changes.
// node e2e/recent-shots.mjs [light|dark] [prefix]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'recent'
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(page.context())
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await resetStore(page, { theme, seed: null })
await page.reload()
await page.getByTestId('tab').first().waitFor()

await page.evaluate(async () => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  const { blankDoc } = await window.__peImport('/src/store/sample.ts')
  const { parsePrompt, toChip } = await window.__peImport('/src/lib/nai.ts')
  const make = (title, tags) => {
    const doc = blankDoc(title)
    for (const t of parsePrompt(tags)) doc.base.prompt[0].chips.push(toChip(t))
    return doc
  }
  const tabs = useTabs.getState()
  const a = tabs.newTab()
  tabs.openInTab(a, make('雨夜单人', '1girl, rain, night'))
  useTabs.getState().saveTab(a)
  const b = useTabs.getState().newTab()
  useTabs.getState().openInTab(b, make('樱花下的师徒', '2girls, cherry blossoms'))
  useTabs.getState().saveTab(b)
  getDocStore(b).getState().setTitle('樱花下的师徒（改）')
  useTabs.getState().closeTab(b)
  useTabs.getState().closeTab(a)
  useTabs.getState().newTab()
})
await page.waitForTimeout(600)
await page.mouse.move(1430, 890)
const grid = page.getByTestId('start-recent-grid')
const b = await grid.boundingBox()
const file = `${out}/${prefix}-grid-${theme}.png`
await page.screenshot({ path: file, clip: { x: b.x - 12, y: b.y - 40, width: b.width + 24, height: b.height + 52 } })
console.log('clip', file, 'cards', await page.getByTestId('start-recent').count())
if (errors.length) console.log('console errors:', errors)
await browser.close()
