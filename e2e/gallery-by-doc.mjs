// Gallery "group by document" view: node e2e/gallery-by-doc.mjs [light|dark] [before|after] [width]
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { seedStacks } from './gallery-stacks-seed.mjs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const tag = process.argv[3] ?? 'after'
const width = Number(process.argv[4] ?? 1440)
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1 })
await isolate(context)
await context.route(/novelai\.net/, (r) => r.abort())
const page = await context.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/novelai\.net|Failed to load resource/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const shot = async (name, loc) => {
  await page.waitForTimeout(350)
  const file = `${out}/bydoc-${tag}-${name}-${theme}-${width}.png`
  if (loc) await loc.screenshot({ path: file })
  else await page.screenshot({ path: file })
  console.log('shot', file)
}
const setPrefs = (p) => page.evaluate(async (p) => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set(p), p)
const pref = (k) => page.evaluate(async (k) => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState()[k], k)
const ui = (k) => page.evaluate(async (k) => (await window.__peImport('/src/store/gallery.ts')).useGalleryUi.getState()[k], k)
const setUi = (p) => page.evaluate(async (p) => (await window.__peImport('/src/store/gallery.ts')).useGalleryUi.getState().set(p), p)
const heads = () => page.getByTestId('gallery-doc-head')
const headTexts = async () => (await heads().allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
const grid = page.getByTestId('gallery-grid')
const pop = page.getByTestId('gallery-view-pop')
const togglePop = async (open) => {
  if ((await pop.isVisible()) !== open) await page.getByTestId('gallery-view-button').click()
  await page.waitForTimeout(450)
}

await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.waitForSelector('[data-testid=app-rail]')
await seedStacks(page)
await page.goto(`${E2E_URL}#/gallery`)
await page.reload()
await page.waitForSelector('[data-testid=gallery-stack]', { timeout: 30000 })
await page.waitForTimeout(1200)

await togglePop(true)
await shot('pop', pop)
await togglePop(false)

if (tag === 'before') {
  await shot('grid')
} else {
  check((await pref('galleryByDoc')) === false, '默认关')
  check((await heads().count()) === 0, '关着时没有文档标题')
  await togglePop(true)
  await page.getByTestId('gallery-bydoc-switch').click()
  await shot('pop-on', pop)
  await togglePop(false)
  const t = await headTexts()
  console.log('     heads:', t.join(' / '))
  check(t.length === 6 && t[t.length - 1].startsWith('导入的图'), `每份文档一行，导入的图在最后（${t.length}）`)
  check(t[0] === '雨夜芙莉莲 21' && t[1] === '雨夜芙莉莲 · 菲伦版 6', '生成时间：最近出过图的文档在前（同左栏「按文档」），名字 + 张数')
  check((await page.getByTestId('gallery-group').count()) === 0, '不再套「叠 / 单张」小标题')
  await shot('grid')

  await setPrefs({ gallerySortDir: 'asc' })
  await page.waitForTimeout(300)
  const asc = await headTexts()
  check(asc[0].startsWith('赛博朋克街头 ') && asc[asc.length - 1].startsWith('导入的图'), `最早的在前：文档顺序反过来，导入的图仍在最后（${asc[0]}）`)
  await setPrefs({ gallerySortBy: 'name', gallerySortDir: 'asc' })
  await page.waitForTimeout(300)
  const byName = (await headTexts()).map((x) => x.replace(/ \d+$/, ''))
  check(byName.slice(0, -1).join('|') === ['海边日落', '猫耳少女', '赛博朋克街头', '雨夜芙莉莲', '雨夜芙莉莲 · 菲伦版'].join('|'), `名称 A → Z：${byName.join(' / ')}`)
  await setPrefs({ gallerySortBy: 'time', gallerySortDir: 'desc' })
  await page.waitForTimeout(300)

  // fold the first document
  const first = heads().first()
  const doc = await first.getAttribute('data-doc')
  const docCells = () => page.locator(`[data-doc-unit="${doc}"]`)
  check((await docCells().count()) > 0, '文档的格子带着所属文档')
  await docCells().first().click()
  check((await ui('selected')).length > 0, '先选中这份文档里的一格')
  await first.click()
  await page.waitForTimeout(350)
  check((await first.getAttribute('aria-expanded')) === 'false' && (await docCells().count()) === 0, '点标题折起来：格子没了')
  check((await ui('selected')).length === 0, '折起时其中选中的去掉')
  await shot('folded', grid)
  await grid.click({ position: { x: 5, y: 600 } }).catch(() => {})
  await page.keyboard.press('Control+a')
  const all = await ui('selected')
  const docIds = await page.evaluate(async (doc) => (await window.__peImport('/src/store/gallery.ts')).useGallery.getState().images.filter((x) => x.tabId === doc).map((x) => x.id), doc)
  check(all.length > 0 && !all.some((id) => docIds.includes(id)), 'Ctrl+A 不选折起来的')
  await setUi({ selected: [], anchor: null, cursor: null })
  await page.keyboard.press('ArrowRight')
  const cur = await ui('cursor')
  check(cur && !docIds.includes(cur), '方向键跳过折起来的')
  await first.click()
  await page.waitForTimeout(350)
  check((await first.getAttribute('aria-expanded')) === 'true' && (await docCells().count()) > 0, '再点展开')

  // ↓ crosses a document heading
  await setUi({ selected: [], anchor: null, cursor: null })
  const before = await heads().nth(1).getAttribute('data-doc')
  await page.keyboard.press('ArrowRight')
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown')
  const tabOf = (id) => page.evaluate(async (id) => (await window.__peImport('/src/store/gallery.ts')).useGallery.getState().images.find((x) => x.id === id)?.tabId, id)
  const after = await tabOf(await ui('cursor'))
  check(after && after !== doc, `↓ 跨过文档标题照常走（到了 ${after}，第二份是 ${before}）`)

  // one document picked on the left: no headings
  await page.locator(`[data-testid=gallery-scope][data-scope="doc:${doc}"]`).click()
  await page.waitForTimeout(400)
  check((await heads().count()) === 0, '左栏选了某份文档：不显示文档标题')
  await page.locator('[data-testid=gallery-scope][data-scope="all"]').click()
  await page.waitForTimeout(400)
  await page.getByTestId('gallery-stack-open').first().click()
  await page.waitForTimeout(400)
  check((await heads().count()) === 0 && !!(await ui('inStack')), '进到叠里：不显示文档标题')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  check((await heads().count()) === 6, '出来后照旧')

  // hover on a heading
  await heads().nth(1).hover()
  await shot('head-hover', heads().nth(1))
  check((await pref('galleryByDoc')) === true, '偏好记下来')

  const tab = await page.evaluate(async () => {
    const { useTabs } = await window.__peImport('/src/store/tabs.ts')
    const id = useTabs.getState().newTab()
    const image = (await window.__peImport('/src/store/gallery.ts')).useGallery.getState().images.find((img) => img.tabId === 'd_rain')
    useTabs.getState().openInTab(id, { ...image.doc, meta: { ...image.doc.meta, docId: 'd_rain', title: 'Open title' } })
    return id
  })
  const rain = heads().and(page.locator('[data-doc="d_rain"]'))
  await expect(rain).toContainText('Open title')
  await page.evaluate(async (id) => {
    const { getDocStore } = await window.__peImport('/src/store/tabs.ts')
    getDocStore(id).getState().setTitle(' ')
  }, tab)
  await expect(rain).toContainText('未命名')
  await page.evaluate(async () => (await window.__peImport('/src/i18n.ts')).setLang('en'))
  await expect(rain).toContainText('Untitled')
}

check(!errors.length, `没有 console 报错 ${errors.slice(0, 3).join(' | ')}`)
await browser.close()
if (fails.length) {
  console.log(`\n${fails.length} FAIL`)
  process.exit(1)
}
