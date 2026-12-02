// Template cards: export a template as a PNG card, drag / paste it back, preview, import, undo, clash hints.
// node e2e/template-card.mjs [light|dark] [prefix]
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'r147'
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, acceptDownloads: true })
const page = await context.newPage()
await isolate(context)
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.waitForLoadState('networkidle')

let fails = 0
const check = (ok, what) => {
  if (!ok) fails++
  console.log(ok ? '  ✓' : '  ✗', what)
}
const shot = async (name, loc) => {
  await page.waitForTimeout(350)
  const file = `${out}/${prefix}-${name}-${theme}.png`
  if (loc) await loc.screenshot({ path: file })
  else await page.screenshot({ path: file })
  console.log('shot', file)
}
const lib = () => page.evaluate(async () => JSON.parse((await window.__peImport('/src/store/storage.ts')).safeStorage.getItem('pe:library')).state)
const lastToast = () => page.locator('[data-sonner-toast]').last()

async function download(trigger) {
  const [d] = await Promise.all([page.waitForEvent('download'), trigger()])
  const path = await d.path()
  return { name: d.suggestedFilename(), bytes: readFileSync(path) }
}
async function drop(file) {
  const dt = await page.evaluateHandle(({ b64, name }) => {
    const t = new DataTransfer()
    t.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'image/png' }))
    return t
  }, { b64: file.bytes.toString('base64'), name: file.name })
  await page.dispatchEvent('main', 'dragenter', { dataTransfer: dt })
  await page.dispatchEvent('main', 'dragover', { dataTransfer: dt })
  await page.dispatchEvent('main', 'drop', { dataTransfer: dt })
}
async function paste(file) {
  await page.evaluate(({ b64, name }) => {
    const t = new DataTransfer()
    t.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true }))
  }, { b64: file.bytes.toString('base64'), name: file.name })
}
const dialog = page.getByTestId('card-import')

// 1. Export a character template from the library page detail.
await page.goto(E2E_URL + '#/library')
await page.locator('[data-testid=lib-node][data-node="c:葬送的芙莉莲"]').click()
await page.locator('[data-testid=lib-item][data-name="芙莉莲"]').click()
await page.waitForTimeout(300)
const card = await download(() => page.getByTestId('lib-detail-export').click())
check(card.name === '芙莉莲.png', `详情 [导出]：文件名 ${card.name}`)
check(card.bytes.subarray(1, 4).toString() === 'PNG' && card.bytes.includes(Buffer.from('tincture')), 'PNG 里有 tincture 块')
const meta = await page.evaluate(async (b64) => {
  const { readPngText } = await window.__peImport('/src/lib/nai-image.ts')
  const m = await readPngText(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]))
  return JSON.parse(m.tincture)
}, card.bytes.toString('base64'))
check(meta.format === 'tincture-template' && meta.version === 1 && meta.kind === 'character' && meta.template.name === '芙莉莲', 'JSON：format / version / kind')
check(typeof meta.image === 'string' && meta.image.startsWith('data:image/'), 'JSON：带配图原文件')
check(!JSON.stringify(meta).includes('templateId'), 'JSON：不带区块的来源模板')
const cardImg = await page.evaluate(async (b64) => {
  const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/png' }))
  return { w: bmp.width, h: bmp.height }
}, card.bytes.toString('base64'))
check(cardImg.w === 768 && cardImg.h > 900, `卡片 ${cardImg.w}×${cardImg.h}`)

// 2. Dropping the same card: identical content -> import disabled.
await drop(card)
await dialog.waitFor()
check((await dialog.getAttribute('data-kind')) === 'character', '拖入：直接弹导入角色模板，不问用途')
check(!(await page.getByTestId('image-intake').isVisible().catch(() => false)), '没有弹「用这张图做什么」')
check((await page.getByTestId('card-import-hint').innerText()) === '模板库中已有相同的角色模板', '相同：灰字')
check(await page.getByTestId('card-import-submit').isDisabled(), '相同：导入置灰')
await shot('import-same', dialog)
await page.keyboard.press('Escape')
await dialog.waitFor({ state: 'detached' })

// 3. Rename the existing one -> no clash; then import, undo.
await page.evaluate(async () => {
  const { useLibrary } = await window.__peImport('/src/store/library.ts')
  const t = useLibrary.getState().characterTemplates.find((x) => x.name === '芙莉莲')
  useLibrary.getState().updateCharacterTemplate(t.id, { name: '芙莉莲（旧）' })
})
const before = (await lib()).characterTemplates.length
await drop(card)
await dialog.waitFor()
check((await page.getByTestId('card-import-hint').innerText()) === '', '不撞名：没有灰字')
check((await page.getByTestId('card-import-body').innerText()).includes('frieren'), '预览：区块 chip')
await shot('import', dialog)
await page.keyboard.press('Enter')
await dialog.waitFor({ state: 'detached' })
await page.waitForTimeout(400)
let after = await lib()
const imported = after.characterTemplates[0]
check(after.characterTemplates.length === before + 1 && imported.name === '芙莉莲' && imported.work === '葬送的芙莉莲', '↵ 导入：加到最前，作品带着')
check(!!imported.imageKey && imported.imageKey.startsWith('tpl-img:'), '配图存进图库文件夹')
check(imported.prompt.every((s) => !s.templateId), '区块无关联')
check((await lastToast().innerText()).includes('已导入角色模板「芙莉莲」'), 'toast 文案')
await shot('toast', lastToast())
await lastToast().getByRole('button', { name: '撤销' }).click()
await page.waitForTimeout(300)
check((await lib()).characterTemplates.length === before, 'toast 撤销：删掉')

// 4. Same-name, different content -> hint, both kept.
await page.evaluate(async () => {
  const { useLibrary } = await window.__peImport('/src/store/library.ts')
  const s = useLibrary.getState()
  const t = s.characterTemplates.find((x) => x.name === '芙莉莲（旧）')
  s.updateCharacterTemplate(t.id, { name: '芙莉莲', note: '改过的备注' })
})
await paste(card)
await dialog.waitFor()
check((await page.getByTestId('card-import-hint').innerText()) === '模板库中已有同名角色模板，将导入为「芙莉莲 2」', 'Ctrl+V 粘贴也认；同名不同内容：灰字')
check(await page.getByTestId('card-import-submit').isEnabled(), '同名：可以导入')
await shot('import-name', dialog)
await page.getByTestId('card-import-submit').click()
await page.waitForTimeout(400)
after = await lib()
check(after.characterTemplates.filter((t) => t.name === '芙莉莲').length === 1 && after.characterTemplates.some((t) => t.name === '芙莉莲 2'), '同名：导入为「芙莉莲 2」')

// 5. Right-click export in the library list (single selection only).
const row = page.locator('[data-testid=lib-item][data-name="菲伦"]')
await row.click({ button: 'right' })
const fern = await download(() => page.getByTestId('lib-item-export').click())
check(fern.name === '菲伦.png', '列表右键「导出为图片」')
await page.keyboard.press('Escape')
await page.locator('[data-testid=lib-item][data-name="修塔尔克"]').click({ modifiers: ['Control'] })
await page.locator('[data-testid=lib-item][data-name="修塔尔克"]').click({ button: 'right' })
await page.getByTestId('lib-item-menu').waitFor()
check((await page.getByTestId('lib-item-export').count()) === 0 && (await page.getByTestId('lib-detail-export').count()) === 0, '多选：右键和详情都没有导出')
await page.keyboard.press('Escape')

// 6. Section template from the assistant panel (right-click + ⋯), and one without an image.
await page.goto(E2E_URL + '#/')
await page.waitForTimeout(500)
await page.getByTestId('library-tab-sections').click()
const tplRow = page.getByTestId('template-row').filter({ hasText: '柔和逆光' }).first()
await tplRow.click({ button: 'right' })
const sec = await download(() => page.getByTestId('template-menu-export').click())
check(sec.name === '柔和逆光.png', '左栏区块右键「导出为图片」')
const plain = page.getByTestId('template-row').filter({ hasText: '雨天' }).first()
await plain.click()
await page.waitForTimeout(250)
const plainCard = await download(async () => {
  await page.getByTestId('template-more').first().click()
  await page.getByTestId('template-more-export').click()
})
check(plainCard.name === '雨天.png', '左栏区块 ⋯「导出为图片」（无配图）')
await page.getByTestId('library-tab-characters').click()
const charRow = page.locator('[data-testid=char-tpl-row]').filter({ hasText: '修塔尔克' }).first()
await charRow.click({ button: 'right' })
const stark = await download(() => page.getByTestId('char-tpl-menu-export').click())
check(stark.name === '修塔尔克.png', '左栏角色右键「导出为图片」')

await page.evaluate(async () => {
  const { useLibrary } = await window.__peImport('/src/store/library.ts')
  const s = useLibrary.getState()
  s.removeSectionTemplate(s.sectionTemplates.find((t) => t.name === '雨天').id)
})
await drop(plainCard)
await dialog.waitFor()
check((await dialog.getAttribute('data-kind')) === 'section' && (await dialog.innerText()).includes('导入区块模板'), '区块卡：导入区块模板')
await shot('import-section', dialog)
await page.keyboard.press('Enter')
await page.waitForTimeout(400)
after = await lib()
check(after.sectionTemplates[0].name === '雨天' && !after.sectionTemplates[0].imageKey, '区块卡导入：无配图')

// 7. An ordinary PNG still asks what to do.
const plainPng = await page.evaluate(async () => {
  const c = document.createElement('canvas')
  c.width = 8
  c.height = 8
  const b = await new Promise((r) => c.toBlob(r, 'image/png'))
  const u = new Uint8Array(await b.arrayBuffer())
  let s = ''
  for (const x of u) s += String.fromCharCode(x)
  return btoa(s)
})
await drop({ name: 'plain.png', bytes: Buffer.from(plainPng, 'base64') })
await page.getByTestId('image-intake').waitFor()
check((await dialog.count()) === 0, '普通图：照旧问用途')
await page.keyboard.press('Escape')

// Card images for review.
for (const [n, f] of [['card-char', card], ['card-section', sec], ['card-plain', plainCard], ['card-stark', stark]]) {
  const file = `${out}/${prefix}-${n}.png`
  const { writeFileSync } = await import('node:fs')
  writeFileSync(file, f.bytes)
  console.log('card', file)
}

check(errors.length === 0, `console 无报错 ${errors.join(' | ')}`)
await browser.close()
console.log(fails ? `${fails} 项失败` : '全部通过')
process.exit(fails ? 1 : 0)
