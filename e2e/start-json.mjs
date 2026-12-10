// Document JSON (pe-doc-ai) dropped or pasted on the start page opens as a new document in that tab.
// node e2e/start-json.mjs [light|dark] [prefix]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'start-json'
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(ctx)
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'])
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.waitForLoadState('networkidle')
await page.waitForTimeout(300)

const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const name = (n) => `${out}/${prefix}-${n}-${theme}.png`
const shot = async (loc, n, pad = 16) => {
  const b = await loc.boundingBox()
  await page.screenshot({ path: name(n), clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + pad * 2, height: b.height + pad * 2 } })
  console.log('shot', name(n))
}
const aiDialog = page.getByTestId('ai-import')
const overlay = page.getByTestId('drop-overlay')
const tabs = () => page.evaluate(async () => {
  const { useTabs } = await window.__peImport('/src/store/tabs.ts')
  const s = useTabs.getState()
  return { order: s.order.length, starts: s.starts.length, active: s.activeId, onStart: s.starts.includes(s.activeId) }
})
const activeDoc = () => page.evaluate(async () => {
  const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
  const d = getDocStore(useTabs.getState().activeId).getState().doc
  const names = (ss) => ss.map((s) => `${s.name}:${s.chips.map((c) => (c.weight === 1 ? c.text : `${c.weight}::${c.text}`)).join('|')}`)
  return { title: d.meta.title, prompt: names(d.base.prompt), uc: names(d.base.uc), chars: d.characters.map((c) => c.name), steps: d.settings.gen.steps, size: `${d.settings.gen.width}x${d.settings.gen.height}` }
})
const toastText = () => page.locator('[data-sonner-toast]').allTextContents().then((t) => t.join(' / '))

const DOC = {
  $schema: 'pe-doc-ai/2',
  complete: true,
  title: '办公室 · 傍晚',
  prompt: [
    { name: '主体', color: 'sky', tags: ['1girl', 'solo', 'looking at viewer'] },
    { name: '外观', color: 'pink', tags: ['red hair', 'long hair', '1.2::ringed eyes::'] },
    { name: '场景', color: 'teal', tags: ['indoors', 'office', 'window'] },
  ],
  uc: [{ name: '水印', color: 'rose', tags: ['signature', 'watermark'] }],
  characters: [],
  settings: { steps: 28, width: 832, height: 1216 },
}

const dragIn = async (fileName, text) => {
  const dt = await page.evaluateHandle(({ fileName, text }) => {
    const t = new DataTransfer()
    t.items.add(new File([text], fileName, { type: 'application/json' }))
    return t
  }, { fileName, text })
  await page.dispatchEvent('body', 'dragenter', { dataTransfer: dt })
  await page.dispatchEvent('body', 'dragover', { dataTransfer: dt })
  return dt
}
const drop = async (fileName, text) => {
  const dt = await dragIn(fileName, text)
  await page.dispatchEvent('body', 'drop', { dataTransfer: dt })
  await page.waitForTimeout(400)
}
const paste = (text) =>
  page.evaluate((t) => {
    const dt = new DataTransfer()
    dt.setData('text/plain', t)
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, text)
const toStart = async () => {
  await page.getByTestId('new-tab').click()
  await page.getByTestId('start-new').waitFor()
  await page.waitForTimeout(200)
}

// 1. Start page: overlay copy while dragging a document JSON.
await page.addStyleTag({ content: '[data-sonner-toaster] { visibility: hidden }' })
await toStart()
const before = await tabs()
await page.mouse.move(2, 890)
const dt = await dragIn('办公室.json', JSON.stringify(DOC, null, 2))
await page.waitForTimeout(350)
const overlayText = await overlay.textContent()
console.log('overlay:', overlayText)
check(overlayText.includes('松开以新建文档'), '开始页拖入文档 JSON：提示层写「松开以新建文档」')
await shot(overlay.locator('.imp-drop-card'), 'overlay', 24)
await page.dispatchEvent('body', 'drop', { dataTransfer: dt })
await page.waitForTimeout(500)

// 2. Drop result: a new document in the same tab, no AI import preview.
check((await aiDialog.count()) === 0, '开始页拖入：不弹「导入 AI 的回答」')
const after = await tabs()
check(after.order === before.order && after.active === before.active && !after.onStart, '开始页拖入：在这个标签页新建文档（不另开标签页）')
const doc = await activeDoc()
console.log('doc:', JSON.stringify(doc))
check(doc.title === '办公室 · 傍晚', '新文档标题用 JSON 的 title')
check(doc.prompt.join(' / ') === '主体:1girl|solo|looking at viewer / 外观:red hair|long hair|1.2::ringed eyes / 场景:indoors|office|window', '正面区块、tag、权重照 JSON')
check(doc.uc.join(' / ') === '水印:signature|watermark', '负面区块照 JSON（没有空白的默认区块）')
check(doc.steps === 28 && doc.size === '832x1216', '设置照 JSON')
check(await page.getByTestId('section').first().isVisible(), '编辑器里看得到区块')
await shot(page.getByTestId('tab-bar'), 'tab', 4).catch(() => console.log('skip tab shot'))

// 3. Ctrl+V on the start page: a reply without "complete" also becomes a new document.
await toStart()
await paste('改好了：\n```json\n' + JSON.stringify({ $schema: 'pe-doc-ai/2', prompt: [{ id: 's_aaaaaaaaaa', name: '场景', tags: ['outdoors', 'rain'] }] }) + '\n```')
await page.waitForTimeout(500)
check((await aiDialog.count()) === 0, '开始页粘贴：不弹「导入 AI 的回答」')
const pasted = await activeDoc()
check(!(await tabs()).onStart && pasted.title === '未命名' && pasted.prompt.join(' / ') === '场景:outdoors|rain' && pasted.uc.length === 0, `开始页粘贴不带 complete 的：新建文档，只有写了的区块（${JSON.stringify(pasted)}）`)

// 4. Not a document JSON on the start page: toast, stay on the start page.
await toStart()
await drop('合集.json', JSON.stringify({ $schema: 'pe-gacha/1', name: 'x', pools: [] }))
check((await tabs()).onStart && (await aiDialog.count()) === 0, '开始页拖入不是文档的 JSON：留在开始页')
check((await toastText()).includes('「合集.json」不是 AI 的回答'), '开始页拖入不是文档的 JSON：toast「不是 AI 的回答」')
await paste(JSON.stringify({ $schema: 'pe-doc-ai/2', comment: '构图是三分法' }))
await page.waitForTimeout(400)
check((await tabs()).onStart && (await toastText()).includes('未读取到文档内容'), '开始页粘贴只有 comment 的回答：留在开始页，toast「未读取到文档内容」')

// 5. From another page while the active tab is a start page: goes back to the editor and creates the document.
await page.getByTestId('page-gallery').click()
await page.waitForTimeout(300)
const d2 = await dragIn('办公室.json', JSON.stringify(DOC))
check((await overlay.textContent()).includes('松开以新建文档'), '别的页面、当前是新标签页：提示层也写「松开以新建文档」')
await page.dispatchEvent('body', 'drop', { dataTransfer: d2 })
await page.waitForTimeout(500)
check(!(await tabs()).onStart && (await activeDoc()).title === '办公室 · 傍晚' && (await page.evaluate(() => location.hash)).replace(/^#\/?/, '') === '', '别的页面拖入：回到编辑器，在新标签页里新建文档')

// 6. Editor with a document open: unchanged, opens the AI import preview.
const d3 = await dragIn('办公室.json', JSON.stringify(DOC))
check((await overlay.textContent()).includes('松开以导入 AI 的回答'), '编辑器里有文档：提示层照旧「松开以导入 AI 的回答」')
await page.dispatchEvent('body', 'drop', { dataTransfer: d3 })
await page.waitForTimeout(500)
check((await aiDialog.count()) === 1, '编辑器里有文档：照旧开「导入 AI 的回答」')
await page.keyboard.press('Escape')

console.log('toasts:', await toastText())
check(!errors.length, `console 没有报错${errors.length ? '：' + errors.join(' | ') : ''}`)
await browser.close()
if (fails.length) {
  console.log(`\n${fails.length} 项没过`)
  process.exit(1)
}
console.log('\n全部通过')
