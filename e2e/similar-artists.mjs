// Similar artists group in the inspector: algorithm tabs, click to replace, undo, lock follows the new name.
// Usage: node e2e/similar-artists.mjs <light|dark> <prefix> [width] [--shots-only]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { routeDanbooru } from './danbooru-mock.mjs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'similar'
const width = Number(process.argv[4] ?? 1440)
const shotsOnly = process.argv.includes('--shots-only')
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width, height: 900 }, deviceScaleFactor: 2 })
await isolate(page.context())
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await routeDanbooru(page)
await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.getByTestId('export-panel').waitFor()
await page.waitForTimeout(800)
await page.addStyleTag({ content: '[data-sonner-toaster]{visibility:hidden}' })

const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const name = (n) => `${out}/${prefix}-similar-${n}-${theme}${width === 1440 ? '' : `-${width}`}.png`
const artSec = page.getByTestId('section').filter({ has: page.getByTestId('section-name').getByText('画师', { exact: true }) }).first()
const chipIn = (scope, text) => scope.getByTestId('chip').filter({ has: page.locator('.chip-text').getByText(text, { exact: true }) }).first()
const panel = page.getByTestId('inspector-panel')
const group = page.getByTestId('similar')
const rows = () => group.getByTestId('similar-row').evaluateAll((els) => els.map((e) => e.dataset.name))
const shotPanel = async (n) => {
  await page.mouse.move(width / 2, 880)
  await page.waitForTimeout(350)
  await panel.screenshot({ path: name(n) })
  console.log('shot', name(n))
}

await chipIn(artSec, 'mika pikazo').click()
await page.getByTestId('inspector-artist').waitFor()
await page.waitForTimeout(600)
await shotPanel('mika')
if (shotsOnly) {
  if (await group.count()) {
    await group.getByTestId('similar-row').nth(1).hover()
    await page.getByTestId('artist-preview').waitFor({ timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(500)
    await page.screenshot({ path: name('peek') })
    console.log('shot', name('peek'))
  }
  await browser.close()
  process.exit(0)
}

await group.getByTestId('similar-row').first().waitFor({ timeout: 10_000 }).catch(() => {})
const mix = await rows()
check(mix.length === 8, `综合：先显示 8 行（${mix.length}）`)
check((await group.getByTestId('similar-algo-mix').getAttribute('data-state')) === 'active', '默认「综合」')
const present = await artSec.locator('.chip-text').allInnerTexts()
check(!mix.some((n) => present.includes(n)), '不出同区块已有的画师')

await group.getByTestId('similar-more').click()
await page.waitForTimeout(250)
check((await rows()).length > 8, `「更多」展开（${(await rows()).length} 行）`)

await group.getByTestId('similar-algo-tag').click()
await page.waitForTimeout(300)
const byTag = await rows()
check(byTag.length === 8 && byTag.join() !== mix.join(), '切「按 tag」：名单变了，又收回 8 行')
const saved = await page.evaluate(async () => JSON.parse((await window.__peImport('/src/store/storage.ts')).safeStorage.getItem('pe:prefs') ?? '{}').state?.similarAlgo)
check(saved === 'tag', `算法选择记进 prefs（${saved}）`)

await group.getByTestId('similar-row').nth(1).hover()
await page.getByTestId('artist-preview').waitFor({ timeout: 3000 }).catch(() => {})
await page.waitForTimeout(400)
const peek = page.getByTestId('artist-preview')
check((await peek.count()) === 1 && (await peek.getAttribute('data-name')) === byTag[1], '悬停一行：右侧出预览')
check(!(await peek.innerText()).includes('拖动到区块中添加'), '预览里没有「拖动到区块中添加」')

const pick = byTag[0]
await group.getByTestId('similar-row').first().click()
await page.waitForTimeout(400)
check((await chipIn(artSec, pick).count()) === 1 && (await chipIn(artSec, 'mika pikazo').count()) === 0, `点一行：换成 ${pick}`)
check((await chipIn(artSec, pick).getAttribute('data-type')) === 'artist' || (await chipIn(artSec, pick).locator('.chip-text').count()) === 1, '还是画师 chip')
check((await page.getByTestId('inspector-literal').first().textContent()) === `artist:${pick}`, '面板跟着显示新画师')
check(!(await rows()).includes(pick) && (await rows()).join() !== byTag.join(), '相似列表换成新画师的')
await page.keyboard.press('Control+z')
await page.waitForTimeout(300)
check((await chipIn(artSec, 'mika pikazo').count()) === 1 && (await chipIn(artSec, pick).count()) === 0, 'Ctrl+Z 一步回到 mika pikazo')

// Random artist block: lock a draw, replace it, the lock follows the new name.
await page.mouse.click(4, 600)
await page.keyboard.press('Escape')
await page.keyboard.press('Escape')
await page.waitForTimeout(400)
await page.locator('[data-testid=lib-folder][data-folder=random]').click()
await page.getByTestId('random-row').nth(1).click()
await page.getByTestId('random-insert').click()
await page.waitForTimeout(800)
const rnd = page.locator('[data-testid=section]').filter({ has: page.getByTestId('random-head') }).first()
let target = null
for (const c of await rnd.getByTestId('chip').all()) {
  await c.click()
  await page.waitForTimeout(500)
  if ((await group.getByTestId('similar-row').count()) > 0) { target = c; break }
}
check(!!target, '随机区块里有在相似表里的画师')
if (target) {
  const old = (await page.getByTestId('inspector-literal').first().textContent()).replace(/^artist:/, '')
  await page.getByTestId('inspector-lock').click()
  await page.waitForTimeout(200)
  check((await chipIn(rnd, old).getByTestId('chip-pin').count()) === 1, `锁住 ${old}`)
  const next = (await rows())[0]
  await group.getByTestId('similar-row').first().click()
  await page.waitForTimeout(400)
  check((await chipIn(rnd, next).count()) === 1 && (await chipIn(rnd, next).getByTestId('chip-pin').count()) === 1, `换成 ${next}，锁定跟着走`)
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(300)
  check((await chipIn(rnd, old).count()) === 1 && (await chipIn(rnd, old).getByTestId('chip-pin').count()) === 1, 'Ctrl+Z：回到原画师，仍锁着')
}

await chipIn(artSec, 'ciloranko').click()
await page.waitForTimeout(500)
check((await page.getByTestId('inspector-artist').count()) === 1 && (await group.count()) === 0, '不在相似表里的画师（ciloranko）：不出这一组')

await group.waitFor({ state: 'detached' }).catch(() => {})
console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'console errors: none')
console.log(fails.length || errors.length ? `${fails.length} failed` : 'all ok')
await browser.close()
process.exit(fails.length || errors.length ? 1 : 0)
