// History strip in time order (H24) with segments (H25): runs added on the right, a segment per prompt version in a row, the latest two
// open, older ones closed to a cover and +N; highlight of source and run.
// Keep the network abort even with a fake fetch: a mock miss must never reach paid NovelAI endpoints.
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'timeline'
const width = Number(process.env.E2E_W ?? 1600)
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })
const wide = width >= 2000

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width, height: 960 }, deviceScaleFactor: 1 })
await isolate(context)
await context.route(/novelai\.net/, (route) => route.abort())
await context.addInitScript(() => {
  const real = window.fetch.bind(window)
  let fake = null
  window.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!u.includes('novelai.net')) return real(input, init)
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
page.on('console', (m) => m.type() === 'error' && !/novelai\.net|Failed to load resource/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const tid = (id) => page.getByTestId(id)
const strip = () => tid('gen-history')
const shot = async (name, loc = strip()) => {
  await page.mouse.move(2, 955)
  await page.waitForTimeout(400)
  const b = await loc.boundingBox()
  const file = `${out}/${prefix}-${name}-${theme}.png`
  await page.screenshot({ path: file, clip: { x: b.x, y: b.y, width: b.width, height: b.height } })
  console.log('shot', file)
}
const idle = () => page.waitForFunction(() => !document.querySelector('[data-testid=gen-button][data-running]'), null, { timeout: 30000 })
const setGen = (gen) => page.evaluate(async (gen) => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  getDocStore(useTabs.getState().activeId).getState().updateGen(gen)
}, gen)
const setCount = async (n) => {
  await tid('params-button').click()
  await tid('set-count-seg').getByText(String(n), { exact: true }).click()
  await tid('params-button').click()
  await page.waitForTimeout(400)
}
const roll = async () => {
  await tid('gen-button').click()
  await page.waitForSelector('[data-testid=gen-button][data-running]')
  await idle()
  await page.waitForTimeout(250)
}
const current = () => strip().locator('[data-testid=history-item][data-current]').getAttribute('data-id')
const item = (id) => strip().locator(`[data-testid=history-item][data-id="${id}"]`)
const docId = () => page.evaluate(async () => Object.keys((await window.__peImport('/src/store/gen.ts')).useGen.getState().history)[0])
const select = (id) => page.evaluate(async (id) => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  useGen.getState().select(Object.keys(useGen.getState().history)[0], id)
}, id)
const segs = () => strip().locator('[data-testid=history-segment]').evaluateAll((els) => els.map((e) => ({
  key: e.dataset.key, v: e.dataset.version ?? e.dataset.label, open: e.hasAttribute('data-open'), n: Number(e.dataset.count),
  cover: e.querySelector('[data-testid=history-cover] [data-testid=history-item]')?.dataset.id ?? null,
})))
const opens = async () => (await segs()).map((x) => (x.open ? 1 : 0)).join('')
const seg = (key) => strip().locator(`[data-testid=history-segment][data-key="${key}"]`)
const segOf = async (id) => (await page.evaluate(async (id) => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  return Object.values(useGen.getState().history)[0].find((x) => x.id === id)?.batch
}, id))
const allIds = () => page.evaluate(async () => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  const { historyOrder } = await window.__peImport('/src/components/gen/history-nav.ts')
  return historyOrder(Object.values(useGen.getState().history)[0]).map((x) => x.id)
})
const paintDone = async () => {
  await tid('tool-inpaint').click()
  await page.waitForSelector('[data-testid=inpaint-editor]')
  await page.waitForTimeout(250)
  const b = await tid('inpaint-image').boundingBox()
  await page.mouse.move(b.x + b.width * 0.4, b.y + b.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width * 0.6, b.y + b.height * 0.5, { steps: 5 })
  await page.mouse.up()
  await tid('mask-done').click()
  await page.waitForSelector('[data-testid=inpaint-panel]')
}
const upscale = async () => {
  await tid('tool-upscale').click()
  if (await tid('tool-confirm').isVisible().catch(() => false)) await tid('tool-run').click()
  await page.waitForSelector('[data-testid=gen-action-running]', { state: 'detached', timeout: 30000 })
  await page.waitForTimeout(400)
}
const atRightEnd = () => strip().locator('[data-slot=scroll-area-viewport]').evaluate((e) => e.scrollLeft + e.clientWidth >= e.scrollWidth - 2)

await page.goto(E2E_URL)
await resetStore(page, {
  theme,
  prefs: { historyOpen: true, ...(wide ? { rightW: 1500, assistOpen: false } : {}) },
  nai: { state: { token: 'pst-test', confirmSpend: false }, version: 1 },
})
await page.reload()
await page.waitForSelector('[data-testid=export-panel]', { timeout: 60000 })
await page.waitForSelector('[data-testid=account-status][data-state=ok]')
await page.addStyleTag({ content: '[data-sonner-toaster]{visibility:hidden!important}' })

// v1 ×3 → v2 ×2 → upscale one → v3 ×2 → inpaint a v2 image ×4, fix the next area on roll 2 ×2 → back to v1's prompt ×2 → v4 ×2
// → upscale the v2 image (joins v4) → one inpaint roll with a prompt that is no version (joins v4)
const v1Steps = await page.evaluate(async () => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  return getDocStore(useTabs.getState().activeId).getState().doc.settings.gen.steps
})
await setCount(3)
await roll()
await setGen({ steps: 24 })
await setCount(2)
await roll()
const v2a = await current()
await upscale()
await setGen({ steps: 25 })
await roll()
await select(v2a)
await page.waitForTimeout(300)
await setCount(1)
await paintDone()
const rolls = []
for (let i = 0; i < 4; i++) {
  if (i === 3) {
    // The last roll is still running here: its placeholder is the right end of the strip.
    await tid('gen-button').click()
    await page.waitForSelector('[data-testid=gen-button][data-running]')
    const lastSection = await strip().locator('[data-testid=history-list] section').evaluateAll((els) => els.filter((e) => !e.parentElement.closest('section')).at(-1)?.dataset.testid)
    check(lastSection === 'history-group-pending', `出图中：占位格在最右（${lastSection}）`)
    await idle()
    await page.waitForTimeout(250)
  } else await roll()
  rolls.push(await current())
}
await select(rolls[1])
await page.waitForTimeout(300)
await paintDone()
const subs = []
for (let i = 0; i < 2; i++) {
  await roll()
  subs.push(await current())
}
await tid('inpaint-panel-end').click()
await setGen({ steps: v1Steps })
await setCount(2)
await roll()
const back = await current()
await setGen({ steps: 26 })
await roll()
const last = await current()
await select(v2a)
await page.waitForTimeout(300)
await upscale()
const up2 = await current()
await select(last)
await page.waitForTimeout(300)
await setGen({ steps: 29 })
await setCount(1)
await paintDone()
await roll()
const stray = await current()
await tid('inpaint-panel-end').click()
await setGen({ steps: 26 })
await page.waitForTimeout(300)

let ss = await segs()
check(JSON.stringify(ss.map((x) => x.v)) === JSON.stringify(['1', '2', '3', '1', '4']), `一段一个标签，换了 prompt 才开新段（${ss.map((x) => x.v).join(' ')}）`)
check((await opens()) === '00011', `默认最近两段展开，更早的收起（${await opens()}）`)
const v4 = ss[4]
// 2: an upscale of a v2 image while the latest segment is v4
check((await segOf(up2)) && (await item(up2).count()) === 1 && (await seg(v4.key).locator(`[data-id="${up2}"]`).count()) === 1, '自查 2：当前段 v4 时放大 v2 的图，结果在最右的 v4 段里')
check((await item(up2).getByTestId('history-badge').count()) === 1 && (await strip().locator('[data-testid=history-segment][data-version="2"]').count()) === 1, '…带角标，不出现新的 v2 标签')
check((await item(up2).getAttribute('aria-label')).startsWith('v2 '), `…悬停 / aria 写 v2（${await item(up2).getAttribute('aria-label')}）`)
// 14: a roll whose prompt is no version
check((await seg(v4.key).locator(`[data-id="${stray}"]`).count()) === 1 && (await segs()).length === 5, '自查 14：prompt 对不上任何一版的重绘不开新段（归进 v4 段）')
// An image's own version: an inpaint roll by the prompt it was sent with, the same in the info bar, the thumbnail and the grid.
const barText = async () => ({
  n: (await tid('version-bar-n').count()) ? (await tid('version-bar-n').innerText()).trim() : null,
  at: (await tid('version-bar-index').count()) ? (await tid('version-bar-index').innerText()).replace(/\s+/g, '') : null,
})
await select(rolls[0])
await page.waitForTimeout(300)
let bt = await barText()
check(bt.n === 'v3' && bt.at === '3/8', `v2 的图用 v3 的 prompt 重绘：信息条写 v3 3 / 8，和横条的段一致（${JSON.stringify(bt)}）`)
check((await item(rolls[0]).getAttribute('aria-label')).startsWith('v3 '), `…缩略图悬停 / aria 写 v3（${await item(rolls[0]).getAttribute('aria-label')}）`)
await select(stray)
await page.waitForTimeout(300)
bt = await barText()
check(bt.n === null && bt.at === null && (await tid('version-bar-seed').count()) === 1, `prompt 对不上任何一版的重绘：信息条不写版本号和 n / m（${JSON.stringify(bt)}）`)
check(!/^v\d/.test(await item(stray).getAttribute('aria-label')), `…缩略图 aria 也不写版本（${await item(stray).getAttribute('aria-label')}）`)
await select(up2)
await page.waitForTimeout(300)
check((await barText()).n === 'v2', '放大结果照旧写原图那一版 v2')
const ids = await allIds()
check(ids.indexOf(back) > ids.indexOf(subs[1]) && ids.at(-1) === stray, '只按时间排：改回 v1 出的图在重绘后面，新图在最右')
const between = await page.evaluate(([a, b]) => {
  const items = [...document.querySelectorAll('[data-testid=gen-history] [data-testid=history-item]')]
  const from = items.find((e) => e.dataset.id === a)
  const to = items.find((e) => e.dataset.id === b)
  const all = [...document.querySelectorAll('[data-testid=gen-history] [data-testid=history-rule], [data-testid=gen-history] [data-testid=history-link]')]
  return all.filter((r) => from.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING && r.compareDocumentPosition(to) & Node.DOCUMENT_POSITION_FOLLOWING).length
}, [back, last])
check(between === 1, `同一段里两组之间一条竖线（${between}）`)

// 4: a roll selected, its source in a closed segment
await select(rolls[2])
await page.waitForTimeout(400)
ss = await segs()
check(ss[1].cover === v2a && !ss[1].open, `自查 4：原图在收起的段里 → 封面是原图，段不展开（${ss[1].cover}）`)
await item(v2a).scrollIntoViewIfNeeded()
check((await item(v2a).getAttribute('data-related')) === 'source' && (await item(v2a).getByTestId('history-source-tag').innerText()) === '原图', '…封面虚线 +「原图」')
await shot('3-select-roll')
// 1: the same folds at any width (closed segments are not about room)
const w0 = await strip().boundingBox()
await page.setViewportSize({ width: 1100, height: 960 })
await page.waitForTimeout(400)
const narrow = await opens()
const w1 = await strip().boundingBox()
await page.setViewportSize({ width, height: 960 })
await page.waitForTimeout(400)
check(narrow === (await opens()) && Math.round(w0.width) !== Math.round(w1.width), `自查 1：右栏 ${Math.round(w0.width)} / ${Math.round(w1.width)} 宽，收起的段一样（${narrow}）`)

// 7: the selected image in a closed segment is its cover, with the ring
await select(ids[1])
await page.waitForTimeout(400)
ss = await segs()
check(ss[0].cover === ids[1] && !ss[0].open && (await item(ids[1]).getAttribute('data-current')) === '', '自查 7：选中的图在收起的段里 → 封面是它，带环')
await shot('1-folded')
// 6: a favourite covers a closed segment
await page.evaluate(async (id) => (await window.__peImport('/src/store/gallery-marks.ts')).useMarks.setState((s) => ({ fav: { ...s.fav, [id]: Date.now() } })), subs[0])
await page.waitForTimeout(300)
check((await segs())[2].cover === subs[0], `自查 6：收藏过的图在收起的段里当封面（${(await segs())[2].cover}）`)
// hover the closed head
await seg(ss[2].key).getByTestId('history-seg-head').hover()
const tip = await page.waitForFunction(() => [...document.querySelectorAll('[data-slot=tooltip-content]')].map((x) => x.textContent.trim()).find((t) => /^v3 · \d+ 张$/.test(t)), null, { timeout: 2000 }).then((h) => h.jsonValue(), () => '')
check(tip === `v3 · ${ss[2].n} 张`, `悬停收起的段头「${tip}」`)
await shot('4-hover-head')

// 8: ←→ over visible thumbnails, ↵ opens, the lightbox walks every image
await item(back).click()
await page.keyboard.press('ArrowLeft')
await page.waitForTimeout(200)
const onCover = (await segs())[2].cover
check((await current()) === onCover, `自查 8：← 进收起的段停在封面上（${await current()}）`)
await page.keyboard.press('ArrowLeft')
await page.waitForTimeout(200)
check((await current()) === (await segs())[1].cover, '…再 ← 直接到前一段的封面（收起的段只停一下）')
await page.keyboard.press('Enter')
await page.waitForTimeout(400)
check((await segs())[1].open, '…↵ 展开选中的图所在的段')
await page.evaluate(async () => (await window.__peImport('/src/store/right-panel.ts')).useLightbox.setState({ open: true }))
await page.waitForTimeout(300)
await select(ids[2])
await page.waitForTimeout(200)
await page.keyboard.press('ArrowLeft')
await page.waitForTimeout(200)
check((await page.evaluate(async () => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  return Object.values(useGen.getState().selected)[0]
})) === ids[1], '…看大图翻页翻得到收起段里的图')
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
// the head click: open / close, the head stays put
const h = seg(ss[0].key).getByTestId('history-seg-head')
await h.scrollIntoViewIfNeeded()
await page.waitForTimeout(200)
const hx = (await h.boundingBox()).x
await h.click()
await page.waitForTimeout(450)
check((await segs())[0].open && Math.abs((await h.boundingBox()).x - hx) < 2, `点段头展开，段头在屏幕上不挪（${Math.round(hx)} → ${Math.round((await h.boundingBox()).x)}）`)
await shot('2-open')
await seg(ss[2].key).getByTestId('history-item').click()
await page.waitForTimeout(300)
check(!(await segs())[2].open && (await current()) === subs[0], '点封面 = 选中它，不展开')
// closing the delete: selection moves inside a closed segment, the cover follows
await page.keyboard.press('Delete')
await page.waitForTimeout(500)
const afterDel = await current()
const s2 = (await segs())[2]
check(!!afterDel && (s2.open || s2.cover === afterDel || !(await seg(s2.key).locator(`[data-id="${afterDel}"]`).count())), `删除后选中挪过去：在收起的段里就当封面（${afterDel}）`)

// 3, 5, 9: a new segment; manual opens survive; a failed run restores
await select(stray)
await page.waitForTimeout(300)
const before5 = await segs()
check(before5[0].open, '自查 5：手动展开了最早的 v1 段')
await setGen({ steps: 27 })
await page.evaluate(() => (window.__naiFailSample = { index: 0, message: 'boom' }))
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-button][data-running]')
await page.waitForTimeout(400)
const during = await segs()
check(!during[3].open && during[4].open && (await tid('history-group-pending').getAttribute('data-label')) === 'next', `自查 3：新开一段时上一段还展开，再往前那段收起（${during.map((x) => (x.open ? 1 : 0)).join('')}）`)
check(await atRightEnd(), '…出图中横条最右不挪（跟着占位格）')
await shot('5-pending')
await idle()
await page.waitForTimeout(500)
check((await segs()).length === 5 && (await opens()) === '11011', `自查 9：出图失败一张没出 → 新段消失，刚收起的段恢复展开（${await opens()}）`)
await roll()
check((await opens()) === '110011' && (await segs()).at(-1).v === '5', `自查 5：再出新的一段，手动展开的 v1、v2 段还开着（${await opens()}）`)
await page.waitForTimeout(300)
check(await atRightEnd(), '…出完横条在最右')
const lastHead = strip().locator('[data-testid=history-segment]').last().getByTestId('history-seg-head')
await lastHead.click()
await page.waitForTimeout(400)
await roll()
check((await opens()) === '110010' && (await segs()).length === 6, `自查 5：手动收起最近那段，再出同一版：它还收着（${await opens()}）`)
check((await segs()).at(-1).cover === (await current()), '…新图是这一段的封面（带环）')

// 11: the AI changed the prompt, no image yet: a lone label, nothing closes
const o11 = await opens()
await page.evaluate(async (docId) => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  const { recordVersion } = await window.__peImport('/src/store/versions.ts')
  const store = getDocStore(useTabs.getState().activeId)
  store.getState().updateGen({ steps: 31 })
  recordVersion(docId, store.getState().doc, { kind: 'ai', aiCount: 1 })
}, await docId())
await page.waitForTimeout(400)
check((await tid('history-group-tail').count()) === 1 && (await opens()) === o11, `自查 11：AI 改完还没出图 → 最右单独一个标签，不收起（${await opens()}）`)

// 12: the grid rows are the strip's segments, newest on top
const stripKeys = (await segs()).map((x) => x.key)
await tid('history-expand').click()
await page.waitForSelector('[data-testid=history-grid]')
await page.waitForTimeout(400)
const gridKeys = await page.getByTestId('history-grid-group').evaluateAll((els) => els.map((e) => e.dataset.key))
check(JSON.stringify(gridKeys) === JSON.stringify([...stripKeys].reverse()), `自查 12：⊞ 一段一行、新的在上（${gridKeys.length} 行 / ${stripKeys.length} 段）`)
check((await page.getByTestId('history-grid-group').filter({ has: page.getByTestId('history-node') }).evaluateAll((els) => els.map((e) => e.dataset.version))).filter((v) => v === '1').length === 2, '…v1 出过两段就是两行')
const gridAria = (id) => page.locator(`[data-testid=history-grid-item][data-id="${id}"]`).getAttribute('aria-label')
check((await gridAria(rolls[0])).startsWith('v3 ') && !/^v\d/.test(await gridAria(stray)), `…⊞ 里重绘结果的 aria 同横条（${await gridAria(rolls[0])} / ${await gridAria(stray)}）`)
await shot('6-grid', page.getByTestId('history-grid'))
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid=history-grid]', { state: 'detached' })

// 10: removing whole segments merges the same-version ones around them under the first key
const k0 = (await segs())[0].key
const gone = (await segs()).slice(1, 3)
await page.evaluate(async (keys) => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  const docId = Object.keys(useGen.getState().history)[0]
  const segs = (await window.__peImport('/src/components/gen/history-nav.ts')).segments
  const { useVersions } = await window.__peImport('/src/store/versions.ts')
  const all = segs(useGen.getState().history[docId], useVersions.getState().byDoc[docId])
  for (const s of all.filter((s) => keys.includes(s.key))) for (const x of s.images) useGen.getState().remove(docId, x.id)
}, gone.map((x) => x.key))
await page.waitForTimeout(600)
const merged = await segs()
check(merged[0].key === k0 && merged[0].v === '1' && merged[0].n === 5 && merged[0].open && merged[1].v === '4', `自查 10：删光中间两段 → 段消失，前后两段 v1 并成一段，开合不乱（${merged.map((x) => `${x.v}:${x.n}${x.open ? '开' : '收'}`).join(' ')}）`)

// 13: a fresh start: the latest two open, the rest closed
await page.reload()
await page.waitForSelector('[data-testid=history-item]')
await page.waitForTimeout(600)
const fresh = await segs()
check(fresh.map((x) => (x.open ? 1 : 0)).join('') === fresh.map((_, i) => (i >= fresh.length - 2 ? 1 : 0)).join(''), `自查 13：打开程序：最近两段展开，其余收起（${fresh.map((x) => (x.open ? 1 : 0)).join('')}）`)
check((await tid('history-earlier').count()) === 0, '没有「更早 N 张」')

check(!errors.length, `console 没有报错 ${errors.join(' | ')}`)
await browser.close()
console.log(fails.length ? `\n${fails.length} 项没过` : '\n全部通过')
process.exit(fails.length ? 1 : 0)
