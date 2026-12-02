// Unique names: saving a clashing document title numbers it, manual renames that clash are refused, duplicates from older data get numbered at startup.
// node e2e/unique-names.mjs [light|dark]
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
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
await page.waitForLoadState('networkidle').catch(() => {})
await page.waitForTimeout(600)

let fails = 0
const check = (ok, what) => {
  if (!ok) fails++
  console.log(ok ? '  ✓' : '  ✗', what)
}
const toastText = (text) => page.locator('[data-sonner-toast]').filter({ hasText: text })
const lib = () => page.evaluate(async () => (await window.__peImport('/src/store/library.ts')).useLibrary.getState())
const shot = async (name, loc) => {
  await page.waitForTimeout(280)
  const b = await loc.boundingBox()
  await page.screenshot({ path: `${out}/r150-${name}-${theme}.png`, clip: { x: b.x - 16, y: b.y - 16, width: b.width + 32, height: b.height + 32 } })
}

console.log('1. 保存撞名：存成「X 2」')
const title = page.getByTestId('doc-title')
await title.fill('樱花下的师徒')
await page.keyboard.press('Control+s')
await page.waitForTimeout(400)
check((await title.inputValue()) === '樱花下的师徒 2', `标题跟着改：${await title.inputValue()}`)
check((await toastText('已保存为「樱花下的师徒 2」').count()) === 1, 'toast：已保存为「樱花下的师徒 2」')
check((await lib()).docs.filter((d) => d.title.startsWith('樱花下的师徒')).length === 2, '我的文档里两份，名字不同')

console.log('2. fork 避开已有的')
await page.evaluate(() => document.activeElement?.blur())
await page.keyboard.press('Control+d')
await page.waitForTimeout(300)
const forked = await title.inputValue()
check(forked === '樱花下的师徒 2 ⑂', `fork：${forked}`)

console.log('3. 开始页改名撞名：不改')
await page.getByTestId('new-tab').click()
await page.waitForTimeout(500)
const card = page.getByTestId('start-doc').filter({ hasText: '樱花下的师徒 2' })
await card.hover()
await card.getByTestId('start-doc-rename').click()
await page.getByTestId('start-doc-title-input').fill('樱花下的师徒')
await page.keyboard.press('Enter')
await page.waitForTimeout(400)
check((await toastText('已有同名文档「樱花下的师徒」').count()) === 1, 'toast：已有同名文档')
check((await lib()).docs.some((d) => d.title === '樱花下的师徒 2'), '名字没改')

console.log('4. 编辑弹窗改名撞名：红字、置灰')
await page.getByTestId('start-doc').first().click()
await page.waitForTimeout(500)
await page.getByTestId('library-tab-characters').click()
await page.waitForTimeout(300)
await page.getByTestId('char-tpl-row').filter({ has: page.getByTestId('char-tpl-name').getByText('辛美尔', { exact: true }) }).first().click({ button: 'right' })
await page.getByTestId('char-tpl-menu-edit').click()
const dialog = page.getByTestId('template-edit')
await dialog.waitFor()
await page.getByTestId('template-edit-name').fill(' 芙莉莲')
await page.waitForTimeout(300)
check((await page.getByTestId('template-edit-clash').innerText()) === '已有同名角色模板「芙莉莲」', '红字：已有同名角色模板')
check(await page.getByTestId('template-edit-save').isDisabled(), '保存置灰')
await shot('edit-clash', dialog)
await page.getByTestId('template-edit-name').fill('辛美尔')
await page.waitForTimeout(300)
check((await page.getByTestId('template-edit-clash').count()) === 0, '改回自己的名字：没有红字')
await page.keyboard.press('Escape')

console.log('5. 启动时给已有的重名加序号')
await page.evaluate(async () => {
  const { useLibrary } = await window.__peImport('/src/store/library.ts')
  useLibrary.setState((s) => ({ characterTemplates: s.characterTemplates.map((t) => (t.name === '辛美尔' ? { ...t, name: '芙莉莲', createdAt: Date.now() } : t)) }))
})
await page.waitForTimeout(1200)
await page.reload()
await page.waitForLoadState('networkidle').catch(() => {})
await page.waitForTimeout(800)
check((await toastText('已为 1 个重名项添加序号').count()) === 1, 'toast：已为 1 个重名项添加序号')
const names = (await lib()).characterTemplates.map((t) => t.name)
check(names.filter((n) => n === '芙莉莲').length === 1 && names.includes('芙莉莲 2'), `后建的改成「芙莉莲 2」：${names.join()}`)

console.log(fails ? `✗ ${fails} 项没过` : '✓ 全过')
console.log(errors.length ? `errors:\n${errors.join('\n')}` : 'errors none')
await browser.close()
process.exit(fails ? 1 : 0)
