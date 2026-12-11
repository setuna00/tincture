// Keep the network abort even with a fake fetch: a mock miss must never reach paid NovelAI endpoints.
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore, unfoldHistory } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'inpaint'
const width = Number(process.env.E2E_W ?? 1600)
const height = 960
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
await isolate(context)
await context.route(/novelai\.net/, (route) => route.abort())
await context.addInitScript(() => {
  const real = window.fetch.bind(window)
  let fake = null
  window.__naiRequests = []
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
const shot = async (name, loc) => {
  await page.waitForTimeout(300)
  const file = `${out}/${prefix}-${name}-${theme}.png`
  if (loc) {
    const b = await loc.boundingBox()
    await page.screenshot({ path: file, clip: { x: Math.max(0, b.x - 6), y: Math.max(0, b.y - 6), width: b.width + 12, height: b.height + 12 } })
  } else await page.screenshot({ path: file })
  console.log('shot', file)
}
const tid = (id) => page.getByTestId(id)
const requests = () => page.evaluate(() => window.__naiRequests)
const idle = () => page.waitForFunction(() => !document.querySelector('[data-testid=gen-button][data-running]'), null, { timeout: 30000 })
const painted = () =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=mask-canvas]')
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++
    return n
  })
const setGen = (gen) => page.evaluate(async (gen) => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  getDocStore(useTabs.getState().activeId).getState().updateGen(gen)
}, gen)
const infills = async () => (await requests()).filter((r) => r.req?.action === 'infill')
const panelPainted = () =>
  page.evaluate(() => {
    const c = document.querySelector('[data-testid=inpaint-panel-mask]')
    if (!c) return -1
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let n = 0
    for (let i = 3; i < d.length; i += 4) if (d[i]) n++
    return n
  })
const cells = () => page.evaluate(() => { const c = document.querySelector('[data-testid=mask-canvas]'); return c.width * c.height })

await page.goto(E2E_URL)
await resetStore(page, { theme, prefs: { historyOpen: true }, nai: { state: { token: 'pst-test' }, version: 1 } })
await page.reload()
await page.waitForSelector('[data-testid=export-panel]', { timeout: 60000 })
await unfoldHistory(page)
await page.waitForSelector('[data-testid=account-status][data-state=ok]')
await page.addStyleTag({ content: '[data-sonner-toaster]{visibility:hidden!important}' })

await tid('chip').first().click()
await page.keyboard.press('Control+k')
const palette = tid('template-palette-input')
await palette.fill('zzz-no-matching-template')
await tid('template-palette-item').first().waitFor({ state: 'hidden' })
await palette.press('Control+Enter')
await page.keyboard.press('Escape')
await palette.waitFor({ state: 'hidden' })
await idle()
check((await requests()).length === 0, 'Ctrl+K 面板里按 Ctrl+Enter 没有发出生成请求')

await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-image]', { timeout: 30000 })
await idle()
const btns = await tid('image-tools').locator('button[data-testid^=tool-]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').replace(/ [\d,]+ Anlas$/, '')))
check(JSON.stringify(btns) === JSON.stringify(['放大', 'Enhance', '变体', '重绘', '更多']), `第二行：放大 · Enhance · 变体 · 重绘 · 更多（${JSON.stringify(btns)}）`)
check((await tid('tool-inpaint-price').innerText()) === '0', `重绘价格 0（Opus 免费一张）（${await tid('tool-inpaint-price').innerText()}）`)
await shot('1-bar', tid('version-bar'))

await tid('tool-inpaint').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
check(await tid('mask-done').isDisabled(), '没涂：完成不能点')
check((await tid('inpaint-actions').innerText()).replace(/\s+/g, ' ').trim() === '退出 完成' && (await tid('mask-strength').count()) === 0, '画布右下只有「退出 | 完成」，强度不在画布里')
check(await tid('mask-undo').isDisabled(), '没涂：撤销不能点')
check((await tid('mask-draw').getAttribute('aria-pressed')) === 'true', '默认画笔')
await shot('2-editor')
const img = tid('inpaint-image')
let box = await img.boundingBox()
check(box.height > 700, `图放大到 ${Math.round(box.width)} × ${Math.round(box.height)}`)
const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy]

await page.mouse.move(...at(0.7, 0.5))
await page.mouse.down()
for (let i = 1; i <= 40; i++) {
  const a = (i / 40) * Math.PI * 2
  await page.mouse.move(...at(0.5 + 0.2 * Math.cos(a), 0.5 + 0.14 * Math.sin(a)))
}
await page.mouse.up()
const ring = await painted()
check(ring > 0 && !(await tid('mask-done').isDisabled()), `画笔涂了 ${ring} 格，完成能点`)
const beforeShortcut = (await requests()).length
await page.keyboard.press('Control+Enter')
await idle()
check((await requests()).length === beforeShortcut && await tid('inpaint-editor').isVisible(), '重绘里按 Ctrl+Enter 没有发出生成请求，窗口仍然打开')
const edges = page.locator('[data-testid=mask-edge] path')
const contour = await edges.first().getAttribute('d')
check((contour ?? '').length > 20, '蒙版沿格子描边')
check((await edges.count()) === 2 && (await edges.last().getAttribute('d')) === contour &&
  (await edges.first().getAttribute('stroke')) === '#000' && (await edges.last().getAttribute('stroke')) === '#fff', '同一条蒙版轮廓先画黑线，再画白线')
await tid('mask-canvas').evaluate((canvas) => {
  const ctx = canvas.getContext('2d')
  const put = ctx.putImageData.bind(ctx)
  window.maskPaints = 0
  ctx.putImageData = (...args) => { window.maskPaints++; return put(...args) }
})
await page.mouse.move(...at(0.5, 0.2), { steps: 8 })
check((await page.evaluate(() => window.maskPaints)) === 0, 'Moving the brush cursor leaves the mask bitmap untouched')
check(((await page.locator('[data-testid=inpaint-cursor] path').first().getAttribute('d')) ?? '').startsWith('M'), '笔刷指针是格子形状的线框')
await page.keyboard.press('e')
await page.mouse.move(...at(0.68, 0.48))
await page.mouse.down()
await page.mouse.move(...at(0.72, 0.52), { steps: 3 })
await page.mouse.up()
const erased = await painted()
check(erased < ring, `E 橡皮擦掉 ${ring} → ${erased}`)
await tid('mask-undo').click()
check((await painted()) === ring, '撤销按钮')
await tid('mask-redo').click()
check((await painted()) === erased, '重做按钮')
await page.keyboard.press('Control+z')
check((await painted()) === ring, 'Ctrl+Z')
await page.keyboard.press('Control+y')
await page.keyboard.press('Control+z')
check((await painted()) === ring, 'Ctrl+Y 再 Ctrl+Z')
await page.keyboard.press('b')
await page.keyboard.press(']')
check((await tid('mask-size-input').inputValue()) === '48', '] 大小 48')
await page.keyboard.press('g')
check((await tid('mask-how').innerText()).includes('单击'), '油漆桶：上面一条写用法')
await page.mouse.click(...at(0.5, 0.5))
const filled = await painted()
check(filled > ring * 2, `油漆桶填心 ${ring} → ${filled}`)
await page.keyboard.down('Alt')
await page.mouse.click(...at(0.5, 0.5))
await page.keyboard.up('Alt')
check((await painted()) === 0, 'Alt + 油漆桶清掉连着的一整块')
await page.keyboard.press('Control+z')
const total = await cells()
await page.keyboard.press('Control+i')
check((await painted()) === total - filled, 'Ctrl+I 反选')
await tid('mask-invert').click()
check((await painted()) === filled, '反选按钮反回来')
await shot('3-filled')
await tid('mask-clear').click()
check((await painted()) === 0 && (await tid('mask-done').isDisabled()), '清空：完成又不能点')
await page.keyboard.press('w')
check(await tid('mask-tol').isVisible(), '魔棒：上面一条是容差')
await page.mouse.click(...at(0.03, 0.03))
const wand = await painted()
check(wand > 50 && wand < total, `魔棒点角落选了 ${wand} 格`)
await page.keyboard.press(']')
check((await tid('mask-tol-input').inputValue()) === '40', '] 容差 40')
await tid('mask-clear').click()
await page.keyboard.press('p')
for (const [x, y] of [[0.2, 0.2], [0.6, 0.25], [0.55, 0.6], [0.25, 0.55]]) await page.mouse.click(...at(x, y))
await page.mouse.move(...at(0.4, 0.4))
check((await page.locator('[data-testid=inpaint-path] circle').count()) === 4, '钢笔：4 个点')
await shot('4-pen')
await page.keyboard.press('Backspace')
check((await page.locator('[data-testid=inpaint-path] circle').count()) === 3, 'Backspace 删上一个点')
await page.mouse.click(...at(0.25, 0.55))
await page.mouse.click(...at(0.2, 0.2))
const pen = await painted()
check(pen > 100, `点回起点闭合，填了 ${pen} 格`)
await page.mouse.click(...at(0.7, 0.7))
await page.mouse.click(...at(0.8, 0.7))
await page.keyboard.press('Escape')
check((await tid('inpaint-editor').count()) === 1 && (await page.locator('[data-testid=inpaint-path]').count()) === 0, 'Esc 先取消画了一半的钢笔，不退出')
await page.keyboard.press('l')
await page.keyboard.down('Alt')
await page.mouse.move(...at(0.3, 0.3))
await page.mouse.down()
for (const [x, y] of [[0.45, 0.3], [0.45, 0.45], [0.3, 0.45], [0.3, 0.3]]) await page.mouse.move(...at(x, y), { steps: 4 })
await page.mouse.up()
await page.keyboard.up('Alt')
const lasso = await painted()
check(lasso < pen, `Alt + 套索减掉一块 ${pen} → ${lasso}`)
await page.keyboard.down('h')
check((await tid('mask-canvas').getAttribute('data-hide')) !== null, '按住 H 隐藏')
await page.keyboard.up('h')
check((await tid('mask-canvas').getAttribute('data-hide')) === null, '松开 H 回来')
await tid('mask-eye').click()
check((await tid('mask-canvas').getAttribute('data-hide')) !== null, '眼睛开关隐藏')
await tid('mask-eye').click()
await page.keyboard.press('b')
const z0 = await tid('mask-zoom').innerText()
await page.mouse.move(...at(0.5, 0.5))
await page.mouse.wheel(0, -300)
await page.waitForTimeout(100)
const z1 = await tid('mask-zoom').innerText()
box = await img.boundingBox()
const cb = await tid('mask-canvas').boundingBox()
check(z1 !== z0 && Math.abs(cb.width - box.width) < 1 && Math.abs(cb.x - box.x) < 1, `滚轮缩放 ${z0} → ${z1}，蒙版跟着`)
await page.keyboard.down(' ')
await page.mouse.down()
await page.mouse.move(box.x + 300, box.y + 300, { steps: 5 })
await page.mouse.up()
await page.keyboard.up(' ')
const b2 = await img.boundingBox()
check(Math.abs(b2.x - box.x) > 20 && (await painted()) === lasso, '空格拖 = 平移不涂')
await page.keyboard.press('Control+0')
check((await tid('mask-zoom').innerText()) === z0, `Ctrl+0 适合 ${z0}`)
box = await img.boundingBox()
check((await page.locator('text=撤销 0').count()) === 1, '编辑器撤销栈没变')
await shot('5-tools')
const srcId = await page.locator('[data-testid=gen-history] [data-testid=history-item][data-current]').getAttribute('data-id')
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid=inpaint-editor]', { state: 'detached' })
check((await tid('inpaint-panel').count()) === 0 && (await tid('gen-button').innerText()).startsWith('生成'), '第一次进来就退出：不进重绘状态')
await tid('tool-inpaint').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
check((await painted()) === 0, '第一次就退出：蒙版不留，再进是空白')
await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.6)
await page.mouse.down()
for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + box.width * (0.35 + i * 0.025), box.y + box.height * 0.62)
await page.mouse.up()
const mask = await painted()
await tid('mask-done').click()
await page.waitForSelector('[data-testid=inpaint-editor]', { state: 'detached' })
await page.waitForSelector('[data-testid=inpaint-panel]')
const mid = await tid('inpaint-panel').evaluate((el) => new Promise((r) => setTimeout(() => r([el.getBoundingClientRect().width, el.getBoundingClientRect().height, Number(getComputedStyle(el).opacity)]), 60)))
await page.waitForTimeout(400)
const narrow = width < 1300
check((await tid('inpaint-panel').getAttribute('data-layout')) === (narrow ? 'row' : 'column'), narrow ? '窄右栏的竖图：上面一行，大图更大' : '竖图：重绘是图区左边一列')
const pb = await tid('inpaint-panel').boundingBox()
const ib = await tid('gen-image').boundingBox()
check(mid[2] < 1 && (narrow ? mid[1] < pb.height : mid[0] < pb.width), `小框挤进来有过渡（60ms 时 ${Math.round(mid[0])}×${Math.round(mid[1])}，不透明度 ${mid[2].toFixed(2)}）`)
if (narrow) check(Math.round(pb.height) === 90 && ib.y >= pb.y + pb.height, `一行 76 + 14 高，大图在下面`)
else check(Math.round(pb.width) === 126 && ib.x >= pb.x + pb.width, `一列 112 + 14 宽，大图被挤到右边（列 ${Math.round(pb.x)}–${Math.round(pb.x + pb.width)}，图从 ${Math.round(ib.x)} 起）`)
check((await tid('inpaint-panel').innerText()).replace(/\s+/g, ' ').includes('重绘 原图 强度'), `小框：重绘 · 原图 · 强度 …（${(await tid('inpaint-panel').innerText()).replace(/\s+/g, ' ')}）`)
check((await panelPainted()) === mask, `小框里的原图叠着蒙版（${await panelPainted()} 格）`)
check((await tid('gen-button').innerText()).startsWith('重绘') && (await tid('gen-button').getAttribute('data-inpaint')) !== null, `底栏是「重绘」（${(await tid('gen-button').innerText()).replace(/\s+/g, ' ')}）`)
check((await tid('gen-price').innerText()).trim() === '0', '重绘价格 0')
check((await infills()).length === 0, '完成不出图')
await shot('6-panel')
await shot('6-panel-zoom', tid('export-panel'))

await tid('inpaint-panel-edit').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
check((await painted()) === mask, '编辑蒙版：画布里是同一块蒙版')
await tid('mask-clear').click()
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid=inpaint-editor]', { state: 'detached' })
check((await panelPainted()) === mask && (await tid('inpaint-panel').count()) === 1, '退出 = 这次的改动不要，还在重绘状态')

const st = (k) => tid(`inpaint-panel-strength-${k}`)
await st('input').fill('0.5')
await st('input').press('Escape')
check((await st('input').inputValue()) === '1.00', 'Esc 还原强度')
await st('input').fill('0.5')
await st('input').press('Enter')
check((await st('input').inputValue()) === '0.50', 'Enter 提交强度 0.50')
await st('input').fill('1')
await st('input').blur()
check((await st('input').inputValue()) === '1.00', '失焦提交强度 1.00')
await st('dec').click()
check((await st('input').inputValue()) === '0.95', '强度 − → 0.95')

await setGen({ steps: 40 })
await page.waitForTimeout(500)
const paid = (await tid('gen-price').innerText()).trim()
check(Number(paid) > 0, `40 步：重绘价格 ${paid}`)
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-confirm][data-inpaint]')
const conf = await tid('gen-confirm').innerText()
check(conf.includes('将按编辑器当前的 prompt 和参数重画原图上涂出的区域。') && !conf.includes('结果加入历史') && !conf.includes('不透明'), `确认框同生成那一套（${conf.replace(/\s+/g, ' ')}）`)
const confSrc = tid('gen-confirm').getByTestId('gen-confirm-source')
check((await confSrc.locator('img').getAttribute('src')) === (await page.locator(`[data-testid=gen-history] [data-testid=history-item][data-id="${srcId}"] img`).getAttribute('src')) && (await confSrc.getByTestId('inpaint-panel-mask').count()) === 1, '确认框里有原图 + 蒙版的小图')
check((await tid('gen-confirm-price').innerText()).trim() === paid, '确认框价格 = 底栏')
check(await tid('gen-confirm-run').evaluate((e) => e === document.activeElement), '确认框打开时焦点在「重绘」上')
await shot('9-confirm', tid('export-panel'))
await page.keyboard.press('Escape')
await page.waitForTimeout(300)
check((await tid('gen-confirm').count()) === 0 && (await infills()).length === 0, 'Esc 收确认框，不出图')
await setGen({ steps: 28 })
await page.waitForTimeout(500)

await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-button][data-running]')
check((await tid('gen-button').innerText()).startsWith('重绘中'), `价格 0 直接抽：底栏「重绘中」（${await tid('gen-button').innerText()}）`)
await idle()
await page.waitForTimeout(500)
const req = (await infills()).at(-1)?.req
check((await infills()).length === 1, '发了一次 infill')
check(req?.model === 'nai-diffusion-5-full-inpainting' || req?.model?.endsWith('-inpainting'), `重绘模型（${req?.model}）`)
check(req?.parameters.mask === 'mask' && req?.parameters.image === 'image' && req?.parameters.add_original_image === false, 'image / mask 段、add_original_image false')
check(req?.parameters.inpaintImg2ImgStrength === 0.95 && req?.parameters.img2img?.strength === 0.95, '强度 0.95 → img2img')
const firstId = await page.locator('[data-testid=gen-history] [data-testid=history-item][data-current]').getAttribute('data-id')
check(firstId !== srcId, '大图跟着最新抽出的一张')
const badge = page.locator('[data-testid=gen-history] [data-testid=history-item][data-current] [data-testid=history-badge]')
check((await badge.getAttribute('data-label')) === 'inpaint', '新图角标 = 重绘')
check((await page.locator('[data-testid=gen-history] [data-testid=history-seg-head]').count()) === 1, '重绘结果不新增版本')
check((await tid('version-bar-seed').count()) === 1, '信息条照常有 seed')
check((await panelPainted()) === mask, '出图后蒙版还在，小框还是原图')
const same = await page.evaluate(async (srcId) => {
  const pick = (id) => document.querySelector(`[data-testid=gen-history] [data-testid=history-item][data-id="${id}"] img`)?.src
  const cur = document.querySelector('[data-testid=gen-history] [data-testid=history-item][data-current] img')?.src
  const load = async (src) => {
    const b = await createImageBitmap(await (await fetch(src)).blob())
    const c = new OffscreenCanvas(b.width, b.height)
    const g = c.getContext('2d')
    g.drawImage(b, 0, 0)
    return g.getImageData(0, 0, 40, 40).data
  }
  if (!pick(srcId) || !cur) return 'missing'
  const [a, b] = await Promise.all([load(pick(srcId)), load(cur)])
  let diff = 0
  for (let i = 0; i < a.length; i += 4) diff = Math.max(diff, Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
  return diff
}, srcId)
check(typeof same === 'number' && same <= 3, `蒙版外和原图一样（最大差 ${same}）`)

await tid('gen-viewer').hover()
await page.keyboard.down('Control')
await page.mouse.wheel(0, -300)
await page.keyboard.up('Control')
await page.waitForTimeout(200)
const tf = () => page.evaluate(() => [...document.querySelectorAll('[data-testid=gen-image], [data-testid=gen-compare]')].map((e) => e.style.transform))
const seedOf = (id) => page.evaluate(async (id) => Object.values((await window.__peImport('/src/store/gen.ts')).useGen.getState().history)[0].find((x) => x.id === id)?.seed, id)
const barOn = async () => [await tid('version-bar').getAttribute('data-image'), Number(await tid('version-bar-seed').innerText())]
check(JSON.stringify(await barOn()) === JSON.stringify([firstId, await seedOf(firstId)]), '对换前：信息条写新图')
await tid('inpaint-panel-thumb').click()
await page.waitForTimeout(250)
const [t1, t2] = await tf()
check((await tid('gen-compare').getAttribute('data-shown')) !== null && (await tid('inpaint-panel-thumb').getAttribute('data-swapped')) !== null, '点小框：大图换成原图，小框换成新图')
check(JSON.stringify(await barOn()) === JSON.stringify([srcId, await seedOf(srcId)]), `对换后：信息条和动作跟着大图写原图（${await barOn()}）`)
check((await tid('inpaint-panel-label').innerText()).trim() === '新图', `对换重绘出的图：小框角上「新图」（${await tid('inpaint-panel-label').innerText()}）`)
await tid('tool-more').click()
await page.waitForSelector('[data-testid=tool-more-menu]')
await page.keyboard.press('Escape')
await page.waitForTimeout(200)
check((await tid('version-bar').getAttribute('data-image')) === srcId, '…打开「更多」菜单再关，还是原图')
check((await tid('gen-image').getAttribute('aria-label')).includes(`seed ${await seedOf(srcId)}`), `…大图的名字写原图（${await tid('gen-image').getAttribute('aria-label')}）`)
await tid('gen-image').click()
await page.waitForSelector('[data-testid=gen-lightbox-image]')
await page.waitForTimeout(200)
check((await tid('gen-lightbox-image').getAttribute('data-id')) === srcId, '…点大图：看大图看的是原图')
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid=gen-lightbox]', { state: 'detached' })
await page.waitForTimeout(200)
check((await tid('gen-compare').getAttribute('data-shown')) !== null && (await tid('version-bar').getAttribute('data-image')) === srcId, '…关掉看大图，还是对换着')
check(!!t1 && t1.includes('scale') && t1 === t2, `对换后取景不变（${t1}）`)
await shot('7-swapped', tid('export-panel'))
await tid('inpaint-panel-thumb').click()
await page.waitForTimeout(250)
check((await tid('gen-compare').getAttribute('data-shown')) === null, '再点换回来')
check(JSON.stringify(await barOn()) === JSON.stringify([firstId, await seedOf(firstId)]), '换回来：信息条和动作跟回新图')

await page.keyboard.press('Control+Enter')
await page.waitForSelector('[data-testid=gen-button][data-running]')
await idle()
await page.waitForTimeout(500)
check((await infills()).length === 2, 'Ctrl+↵ 再抽一次')
const thumbSrc = await page.locator('[data-testid=inpaint-panel-thumb] img').first().getAttribute('src')
const srcThumb = await page.locator(`[data-testid=gen-history] [data-testid=history-item][data-id="${srcId}"] img`).getAttribute('src')
check(thumbSrc === srcThumb, '原图一直是开头那张，不跟着变成最新的')
await page.locator(`[data-testid=gen-history] [data-testid=history-item][data-id="${firstId}"]`).click()
await page.waitForTimeout(200)
check((await page.locator('[data-testid=inpaint-panel-thumb] img').first().getAttribute('src')) === srcThumb, '点同一串的别的图：大图换，小框不动')

await tid('tool-inpaint').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
check((await painted()) === 0, '在结果上点「重绘」：以这张为原图，蒙版从空白开始')
await page.keyboard.press('Escape')
await page.waitForSelector('[data-testid=inpaint-editor]', { state: 'detached' })
check((await page.locator('[data-testid=inpaint-panel-thumb] img').first().getAttribute('src')) === srcThumb, '退出：原图不变')

await tid('inpaint-panel-end').click()
const gone = await tid('inpaint-panel').evaluate((el) => new Promise((r) => setTimeout(() => r(el.isConnected ? Number(getComputedStyle(el).opacity) : -1), 60)))
check(gone > 0 && gone < 1, `结束重绘：小框淡出（60ms 时不透明度 ${gone}）`)
await page.waitForSelector('[data-testid=inpaint-panel]', { state: 'detached' })
check((await tid('gen-button').innerText()).startsWith('生成'), '结束重绘：回到「生成」')
check((await page.locator('[data-testid=gen-history] [data-testid=history-item][data-current]').getAttribute('data-id')) === firstId, '大图还是正在看的那张')

await setGen({ width: 1216, height: 832 })
await page.waitForTimeout(300)
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-button][data-running]')
await idle()
await page.waitForTimeout(400)
await tid('tool-inpaint').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
box = await img.boundingBox()
await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5)
await page.mouse.down()
await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 6 })
await page.mouse.up()
await tid('mask-done').click()
await page.waitForSelector('[data-testid=inpaint-panel]')
await page.waitForTimeout(400)
check((await tid('inpaint-panel').getAttribute('data-layout')) === 'row', '横图：重绘是图区上面一行')
const rb = await tid('inpaint-panel').boundingBox()
const lb = await tid('gen-image').boundingBox()
check(Math.round(rb.height) === 90 && lb.y >= rb.y + rb.height, `一行 76 + 14 高，大图在下面（行到 ${Math.round(rb.y + rb.height)}，图从 ${Math.round(lb.y)} 起）`)
await shot('8-landscape', tid('export-panel'))
await tid('inpaint-panel-end').click()
await page.waitForSelector('[data-testid=inpaint-panel]', { state: 'detached' })
await setGen({ width: 832, height: 1216 })

await page.locator('[data-testid=gen-history] [data-testid=history-item]').first().click()
await tid('tool-more').click()
await tid('tool-bg-removal').click()
await tid('tool-run').click()
await page.waitForSelector('[data-testid=gen-action-running]')
await page.waitForSelector('[data-testid=gen-action-running]', { state: 'detached', timeout: 30000 })
await page.waitForTimeout(500)
await tid('tool-inpaint').click()
await page.waitForSelector('[data-testid=inpaint-editor]')
await page.waitForTimeout(300)
const auto = await painted()
check(auto > 0, `去背景的图：自动涂了 ${auto} 格`)
await shot('10-cutout')
await tid('mask-done').click()
await page.waitForSelector('[data-testid=inpaint-panel]')
await setGen({ steps: 40 })
await page.waitForTimeout(500)
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-confirm][data-inpaint]')
check((await tid('gen-confirm').innerText()).includes('原图不透明的部分保持不变'), '透明图的确认框多一句')
await page.keyboard.press('Escape')
await setGen({ steps: 28 })
await page.waitForTimeout(500)
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-button][data-running]')
await idle()
await page.waitForTimeout(500)
const keep = await page.evaluate(async () => {
  const items = [...document.querySelectorAll('[data-testid=gen-history] [data-testid=history-item]')]
  const cur = items.find((x) => x.hasAttribute('data-current'))
  const src = cur.querySelector('img').src
  const srcs = items.map((x) => x.querySelector('img').src)
  const cut = srcs[srcs.indexOf(src) - 1] ?? srcs[0]
  const load = async (u) => {
    const b = await createImageBitmap(await (await fetch(u)).blob())
    const c = new OffscreenCanvas(b.width, b.height)
    const g = c.getContext('2d')
    g.drawImage(b, 0, 0)
    return { d: g.getImageData(0, 0, b.width, b.height).data, w: b.width, h: b.height }
  }
  const [a, b] = await Promise.all([load(cut), load(src)])
  let diff = 0
  let corner = 0
  const cx = a.w >> 1
  const cy = a.h >> 1
  for (let y = cy - 20; y < cy + 20; y++)
    for (let x = cx - 20; x < cx + 20; x++) {
      const i = (y * a.w + x) * 4
      for (let c = 0; c < 3; c++) diff = Math.max(diff, Math.abs(a.d[i + c] - b.d[i + c]))
    }
  corner = b.d[3]
  return { diff, corner }
})
check(keep.diff <= 3, `主体不变（最大差 ${keep.diff}）`)
check(keep.corner > 200, `原来透明的角上画了新背景（alpha ${keep.corner}）`)
await shot('11-cutout-done')

// Swapping in an image this inpaint run did not draw: no "new image" label on the thumbnail.
const other = await page.evaluate(async () => {
  const { useGen } = await window.__peImport('/src/store/gen.ts')
  const { useInpaint } = await window.__peImport('/src/store/inpaint.ts')
  const [docId, list] = Object.entries(useGen.getState().history)[0]
  const src = useInpaint.getState().active[docId]
  const x = list.find((i) => i.id !== src.id && !(i.label === 'inpaint' && i.sourceId === src.id))
  useGen.getState().select(docId, x.id)
  return x.id
})
await page.waitForTimeout(250)
await tid('inpaint-panel-thumb').click()
await page.waitForTimeout(250)
const otherLabel = await tid('inpaint-panel-label').evaluate((el) => ({ text: el.innerText.trim(), vis: getComputedStyle(el).visibility }))
check((await tid('inpaint-panel-thumb').getAttribute('data-swapped')) !== null && otherLabel.vis === 'hidden' && !otherLabel.text.includes('新图'),
  `对换和这次重绘无关的图（${other}）：小框不标「新图」（${JSON.stringify(otherLabel)}）`)

check(!errors.length, `console 没有报错 ${errors.join(' | ')}`)
await browser.close()
console.log(fails.length ? `\n${fails.length} 项没过` : '\n全部通过')
process.exit(fails.length ? 1 : 0)
