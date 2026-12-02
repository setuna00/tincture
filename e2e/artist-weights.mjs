// Artist weight defaults live in Settings → Advanced; random blocks follow them unless the block was edited.
// Usage: node e2e/artist-weights.mjs [light|dark] [prefix]   (prefix set = also write clip shots to e2e/shots)
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore, stored } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? ''
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(page.context())
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.waitForLoadState('networkidle')
await page.waitForTimeout(300)

let fails = 0
const check = (ok, msg) => {
  console.log(ok ? '  ✓' : '  ✗', msg)
  if (!ok) fails++
}
const clip = async (loc, name, pad = 12) => {
  if (!prefix) return
  await page.mouse.move(2, 890)
  await page.waitForTimeout(250)
  const b = await loc.boundingBox()
  const file = `${out}/${prefix}-${name}-${theme}.png`
  await page.screenshot({ path: file, clip: { x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2 } })
  console.log('clip', file)
}
const advanced = () => page.getByTestId('settings-nav-advanced')
const hasAdvanced = async () => (await advanced().count()) > 0

const openSettings = async () => {
  await page.getByTestId('rail-settings').click()
  await page.waitForTimeout(400)
}
const backToEditor = async () => {
  await page.getByTestId('page-editor').click()
  await page.waitForTimeout(400)
}

console.log('设置侧栏')
await openSettings()
await clip(page.getByTestId('settings-nav').locator('nav'), 'settings-nav', 4)
if (await hasAdvanced()) {
  const ids = await page.locator('[data-testid^=settings-nav-]').evaluateAll((els) => els.map((e) => e.dataset.testid.replace('settings-nav-', '')))
  check(ids.join() === 'general,account,gen,defaults,content,ai,library,advanced,about', `「高级」在「关于」前面（${ids.join()}）`)
  await advanced().click()
  await page.waitForTimeout(400)
  const sec = page.getByTestId('set-artist-weights')
  check((await page.getByTestId('set-weight-main').inputValue()) === '0.45', '主 默认 0.45')
  check((await page.getByTestId('set-weight-rest').inputValue()) === '0.35', '其余 默认 0.35')
  check((await page.getByTestId('set-weight-min').inputValue()) === '0.25' && (await page.getByTestId('set-weight-max').inputValue()) === '0.45', '随机 默认 0.25 至 0.45')
  await clip(sec, 'settings-advanced')
  const main = page.getByTestId('set-weight-main')
  await main.fill('0.05')
  await main.press('Enter')
  check((await main.inputValue()) === '0.1', '下限夹到 0.1')
  await main.fill('0.6')
  await main.press('Enter')
  const rest = page.getByTestId('set-weight-rest')
  await rest.fill('0.3')
  await rest.press('Enter')
  const min = page.getByTestId('set-weight-min')
  const max = page.getByTestId('set-weight-max')
  await max.fill('0.2')
  await max.press('Enter')
  check((await min.inputValue()) === '0.2' && (await max.inputValue()) === '0.25', '上下限排好序')
  const saved = JSON.parse(await stored(page, 'pe:prefs')).state?.artistWeights
  check(JSON.stringify(saved) === JSON.stringify({ main: 0.6, rest: 0.3, range: [0.2, 0.25] }), `存进偏好（${JSON.stringify(saved)}）`)
}
await backToEditor()

console.log('画师随机按设置')
await page.locator('[data-testid=lib-folder][data-folder=random]').click()
await page.waitForTimeout(300)
const rows = page.getByTestId('random-row')
await rows.nth(1).click()
await page.waitForTimeout(250)
await page.getByTestId('random-insert').click()
await page.waitForTimeout(600)
const art = page.locator('[data-testid=section]').filter({ has: page.getByTestId('random-head') }).first()
await art.locator('.section-head').click({ position: { x: 120, y: 12 } })
await page.waitForTimeout(400)
const weights = () => art.locator('[data-testid=chip]').evaluateAll((els) => els.map((e) => e.querySelector('.chip-w')?.textContent ?? '1').join())
await page.getByTestId('gacha-weight').getByText('主次').click()
await page.waitForTimeout(350)
const row = page.getByTestId('random-weight-row')
await clip((await row.count()) ? row : page.getByTestId('gacha-weight'), 'panel-main')
const after = (await page.getByTestId('random-weight-values-rest').count()) > 0
if (after) {
  check((await weights()) === '0.6,0.3,0.3', `主次跟着设置：0.6 / 0.3 / 0.3（${await weights()}）`)
  check((await page.getByTestId('random-weight-values-main').inputValue()) === '0.6' && (await page.getByTestId('random-weight-values-rest').inputValue()) === '0.3', '面板显示设置里的数')
  const rest = page.getByTestId('random-weight-values-rest')
  await rest.fill('0.5')
  await rest.press('Enter')
  await page.waitForTimeout(250)
  check((await weights()) === '0.6,0.5,0.5', '面板单块改「其余」')
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(250)
  check((await weights()) === '0.6,0.3,0.3', 'Ctrl+Z 一步回去')
}
await page.getByTestId('gacha-weight').getByText('随机').click()
await page.waitForTimeout(350)
await clip((await row.count()) ? row : page.getByTestId('gacha-weight'), 'panel-rand')
if (after) {
  const ws = (await weights()).split(',')
  check(ws.every((w) => ['0.2', '0.25'].includes(w)), `随机在设置的范围里（${ws.join()}）`)
  const wMin = page.getByTestId('random-weight-values-min')
  await wMin.fill('0.15')
  await wMin.press('Enter')
  await page.waitForTimeout(200)
  check((await wMin.inputValue()) === '0.15', '面板能填 0.15（下限 0.1）')
}

check(errors.length === 0, `控制台没报错${errors.length ? '：' + errors.join(' | ') : ''}`)
await browser.close()
console.log(fails ? `${fails} 项不过` : '全部通过')
process.exit(fails ? 1 : 0)
