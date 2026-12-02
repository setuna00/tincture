import { expect, test, type Locator, type Page } from '@playwright/test'
import { routeDanbooru } from './danbooru-mock.mjs'
import { isolate, resetStore } from './store.mjs'

const SHOTS = 'e2e/shots'
let errors: string[] = []

test.beforeEach(async ({ page, context, baseURL }) => {
  errors = []
  await isolate(context, baseURL)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(String(e)))
  await routeDanbooru(page)
  // The app starts after load; wait for its status bar before resetting storage to avoid racing startup.
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
  await page.getByTestId('status-bar').waitFor()
  await page.waitForLoadState('networkidle')
})

test.afterEach(() => {
  expect(errors, 'console 不应有报错').toEqual([])
})

const pageOf = (scope: Page | Locator): Page => ('page' in scope && typeof scope.page === 'function' ? (scope as Locator).page() : (scope as Page))
const chip = (scope: Page | Locator, text: string) =>
  scope.getByTestId('chip').filter({ has: pageOf(scope).locator('.chip-text').getByText(text, { exact: true }) })
const section = (page: Page, name: string) =>
  page.getByTestId('section').filter({ has: page.getByTestId('section-name').getByText(name, { exact: true }) }).first()
const chipTexts = (scope: Locator) => scope.locator('[data-testid=chip] .chip-text').allTextContents()
const sectionNames = (page: Page, box: string) => page.getByTestId(`box-${box}`).getByTestId('section-name').allTextContents()
const exportBase = (page: Page) => page.getByTestId('export-base.prompt').getByTestId('export-text')
const ownText = (page: Page) =>
  exportBase(page).evaluate((el) => {
    const c = el.cloneNode(true) as HTMLElement
    c.querySelectorAll('[data-testid=export-added]').forEach((e) => e.remove())
    return c.textContent ?? ''
  })
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
/** Radix returns focus when its exit animation ends; wait before focusing the next control. */
async function pickLang(page: Page, v: string) {
  await page.getByTestId('chip-lang').click()
  await page.getByTestId(`chip-lang-${v}`).click()
  await expect(page.locator('[data-slot=dropdown-menu-content]')).toHaveCount(0)
}
const inspector = (page: Page) => page.getByTestId('inspector-panel')
const folder = (page: Page, path: string) => page.getByTestId('tpl-tree').locator(`[data-testid=template-folder][data-path="${path}"]`)
const templateRow = (page: Page, name: string) => page.getByTestId('template-row').filter({ has: page.getByTestId('template-name').getByText(name, { exact: true }) })
const templateItem = (_page: Page, row: Locator) => row.locator('xpath=..')
// Opens a structured doc (主体 / 画风 / 质量 + 负面, no tags) in the current new tab.
async function newDoc(page: Page) {
  await page.evaluate(async () => {
    const { useTabs } = await window.__peImport('/src/store/tabs.ts')
    const { blankDoc } = await window.__peImport('/src/store/sample.ts')
    useTabs.getState().openInTab(useTabs.getState().activeId, blankDoc())
  })
  await page.getByTestId('doc-title').waitFor()
}

async function insertTemplate(page: Page, row: Locator) {
  await row.click()
  await templateItem(page, row).getByTestId('template-insert').click()
}

async function drag(page: Page, from: Locator, to: Locator, opts: { dx?: number; dy?: number } = {}) {
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 2, { steps: 4 })
  // dnd-kit activation can lag under parallel load; wait for the active drag before moving to the drop target.
  await page.waitForFunction(() => !!document.documentElement.dataset.dnd, null, { timeout: 2000 }).catch(() => {})
  const tx = b.x + b.width / 2 + (opts.dx ?? 0)
  const ty = b.y + b.height / 2 + (opts.dy ?? 0)
  await page.mouse.move(tx, ty, { steps: 14 })
  await page.waitForTimeout(120)
  await page.mouse.move(tx + 1, ty, { steps: 2 })
  await page.waitForTimeout(80)
  await page.mouse.up()
  await page.waitForTimeout(300)
}

test('文字不被裁：g / y / p 的下半截完整', async ({ page }) => {
  for (const t of ['cherry blossoms', 'blue sky', 'depth of field', 'high complexity']) {
    const text = chip(page, t).locator('.chip-text')
    const clipped = await text.evaluate((el) => el.scrollHeight > el.clientHeight + 0.5)
    expect(clipped, `${t} 不应被纵向裁切`).toBe(false)
  }
  await page.evaluate(() => document.documentElement.style.setProperty('--chip-h', '20px'))
  const clipped = await chip(page, 'cherry blossoms').locator('.chip-text').evaluate((el) => el.scrollHeight > el.clientHeight + 0.5)
  expect(clipped).toBe(false)
})

test('权重数字在 tag 前面，用 chip 自己的颜色，深浅表示大小', async ({ page }) => {
  const up = chip(page, 'cherry blossoms').getByTestId('chip-weight')
  const down = chip(page, 'light particles').getByTestId('chip-weight')
  const neg = chip(page, 'monochrome').getByTestId('chip-weight')
  await expect(up).toHaveText('1.2')
  await expect(up).toHaveAttribute('data-dir', 'up')
  await expect(down).toHaveAttribute('data-dir', 'down')
  await expect(neg).toHaveAttribute('data-dir', 'neg')
  const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(await bg(up)).toMatch(/oklch\([\d.]+ [\d.]+ 185 \//)
  expect(await bg(down)).toMatch(/oklch\([\d.]+ [\d.]+ 185 \//)
  const alpha = (s: string) => Number(s.match(/\/ ([\d.]+)\)/)![1])
  expect(alpha(await bg(up))).toBeGreaterThan(alpha(await bg(down)))
  const w = (await up.boundingBox())!
  const tx = (await chip(page, 'cherry blossoms').locator('.chip-text').boundingBox())!
  expect(w.x + w.width).toBeLessThanOrEqual(tx.x)
  expect(tx.x - (w.x + w.width)).toBeLessThan(8)
  expect(w.width).toBeLessThan(32)
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/weights.png`, clip: { x: 296, y: 120, width: 790, height: 360 } })
})

test('语言模式：英前 / 中前 / 只英 / 只中', async ({ page }) => {
  const smile = chip(page, 'smile')
  const pos = async () => ({ en: (await smile.locator('.chip-en').boundingBox())?.x ?? -1, zh: (await smile.locator('.chip-zh').boundingBox())?.x ?? -1 })
  let p = await pos()
  expect(p.en).toBeLessThan(p.zh)
  const pick = (v: string) => pickLang(page, v)
  await pick('zh-en')
  p = await pos()
  expect(p.zh).toBeLessThan(p.en)
  await page.screenshot({ path: `${SHOTS}/lang-zh-en.png`, clip: { x: 296, y: 120, width: 790, height: 200 } })
  await pick('en')
  await expect(smile.locator('.chip-zh')).toBeHidden()
  await pick('zh')
  await expect(smile.locator('.chip-en')).toBeHidden()
  await expect(smile.locator('.chip-zh')).toBeVisible()
})

test('hover 只出 ×，× 删除后 Ctrl+Z 恢复，Ctrl+Shift+Z 重做', async ({ page }) => {
  const smile = chip(page, 'smile')
  await smile.hover()
  await expect(smile.locator('.chip-x')).toHaveCSS('opacity', '1')
  await expect(smile.locator('.chip-tab')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/hover.png`, clip: { x: 296, y: 120, width: 790, height: 120 } })
  await smile.locator('.chip-x').click()
  await expect(chip(page, 'smile')).toHaveCount(0)
  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+z`)
  await expect(chip(page, 'smile')).toHaveCount(1)
  await page.keyboard.press(`${mod}+Shift+z`)
  await expect(chip(page, 'smile')).toHaveCount(0)
})

test('单击选中 → 面板调权重 / 预设 / 禁用 / 删除；Esc 逐级退出（tag → 区块 → 无）', async ({ page }) => {
  await chip(page, 'smile').click()
  await expect(chip(page, 'smile')).toHaveAttribute('data-selected', '')
  await expect(inspector(page).getByTestId('inspector-literal')).toHaveText('smile')
  await page.screenshot({ path: `${SHOTS}/inspector.png` })

  await inspector(page).getByRole('button', { name: '提高权重' }).click()
  await inspector(page).getByRole('button', { name: '提高权重' }).click()
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.1')
  await inspector(page).getByRole('button', { name: '0.8', exact: true }).click()
  await expect(exportBase(page)).toContainText('0.8::smile::')
  const input = inspector(page).getByTestId('inspector-weight-input')
  await input.fill('1.35')
  await input.press('Enter')
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.35')

  await inspector(page).getByTestId('inspector-toggle-disabled').click()
  await expect(chip(page, 'smile')).toHaveAttribute('data-disabled', '')

  await page.keyboard.press('Escape')
  await expect(chip(page, 'smile')).not.toHaveAttribute('data-selected', '')
  await expect(page.getByTestId('inspector-panel')).toHaveCount(0)
  await expect(page.getByTestId('section-inspector')).toBeVisible()
  await expect(section(page, '主体')).toHaveAttribute('data-selected', '')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('section-inspector')).toHaveCount(0)
  await expect(page.getByTestId('template-library')).toBeVisible()

  await chip(page, 'cowboy shot').click()
  await inspector(page).getByTestId('inspector-delete').click()
  await expect(chip(page, 'cowboy shot')).toHaveCount(0)
})

test('选中后按 Delete 删除', async ({ page }) => {
  await chip(page, 'smile').click()
  await page.keyboard.press('Delete')
  await expect(chip(page, 'smile')).toHaveCount(0)
})

test('相关（同组官方）和自定义写法分开显示，点击替换', async ({ page }) => {
  const fern = page.getByTestId('character').nth(1)
  await chip(fern, 'long hair').click()
  const related = inspector(page).getByTestId('related')
  const custom = inspector(page).getByTestId('custom')
  await expect(related.getByTestId('related-chip').first()).toBeVisible()
  await expect(custom.getByTestId('variant-chip')).toHaveCount(2)

  await custom.getByTestId('variant-chip').filter({ hasText: 'long flowing hair' }).getByRole('button').first().click()
  await expect(chip(fern, 'long flowing hair')).toHaveCount(1)
  await expect(custom.getByTestId('variant-base')).toHaveText(/long hair/)
  await custom.getByTestId('variant-input').fill('silky long hair')
  await custom.getByTestId('variant-input').press('Enter')
  await expect(custom.getByTestId('variant-chip')).toHaveCount(3)
  await page.screenshot({ path: `${SHOTS}/variants.png` })
  const variants = custom.getByTestId('variant-chip')
  const order = await variants.allTextContents()
  await custom.getByRole('button', { name: '删除写法 silky long hair', exact: true }).click()
  await expect(variants).toHaveCount(2)
  const removed = page.locator('[data-sonner-toast]').filter({ hasText: '已删除写法「silky long hair」' })
  await removed.getByRole('button', { name: '撤销' }).click()
  await expect(variants).toHaveText(order)
  await custom.getByRole('button', { name: '删除写法 messy long hair', exact: true }).click()
  await expect(variants).toHaveCount(2)
  await page.locator('[data-sonner-toast]').filter({ hasText: '已删除写法「messy long hair」' }).getByRole('button', { name: '撤销' }).click()
  await expect(variants).toHaveText(order)
  await custom.getByTestId('variant-base').click()
  await expect(chip(fern, 'long hair')).toHaveCount(1)

  const first = (await related.getByTestId('related-chip').first().locator('.chip-text').textContent())!
  await related.getByTestId('related-chip').first().click()
  await expect(chip(fern, first)).toHaveCount(1)
})

test('选中画师 tag：画师库的 3 张作品图 + 收藏 / 加入合集 / 在画师库中查看，没有复制按钮', async ({ page }) => {
  await chip(page, 'mika pikazo').click()
  const head = inspector(page).getByTestId('inspector-artist')
  await expect(head.locator('[data-testid=artist-media] img[data-state=ok]')).toHaveCount(3, { timeout: 10_000 })
  await expect(head.getByTestId('inspector-artist-star')).toBeVisible()
  await expect(head.getByTestId('inspector-artist-collections')).toBeVisible()
  await expect(head.getByTestId('inspector-artist-open')).toHaveText('在画师库中查看')
  await expect(inspector(page).getByTestId('related')).toHaveCount(0)
  await expect(inspector(page).getByRole('button', { name: '复制' })).toHaveCount(0)
})

test('选中面板的撤销 / 重做按钮', async ({ page }) => {
  await chip(page, 'smile').click()
  await expect(page.getByTestId('inspector-undo')).toBeDisabled()
  await inspector(page).getByRole('button', { name: '1.5', exact: true }).click()
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.5')
  await page.getByTestId('inspector-undo').click()
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveCount(0)
  await page.getByTestId('inspector-redo').click()
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.5')
})

test('相关 / 自定义：可折叠，超长"显示更多"，换选别的 tag 后收回', async ({ page }) => {
  const fern = page.getByTestId('character').nth(1)
  await chip(fern, 'long hair').click()
  const related = page.getByTestId('related')
  await expect(related.getByTestId('related-chip')).toHaveCount(8)
  await related.getByTestId('related-more').click()
  expect(await related.getByTestId('related-chip').count()).toBeGreaterThan(8)
  await chip(fern, 'purple hair').click()
  await expect(related.getByTestId('related-chip')).toHaveCount(8)
  await page.getByTestId('related-toggle').click()
  await expect(related.getByTestId('related-chip')).toHaveCount(0)
  await page.getByTestId('related-toggle').click()
  await expect(related.getByTestId('related-chip').first()).toBeVisible()
})

test('滚轮：没选中的 chip 上照常滚页面、不改权重', async ({ page }) => {
  const sky = chip(page, 'blue sky')
  await sky.hover()
  const viewport = page.getByTestId('editor-scroll').locator('[data-slot=scroll-area-viewport]')
  await page.mouse.wheel(0, 200)
  await expect.poll(() => viewport.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  await expect(sky.getByTestId('chip-weight')).toHaveCount(0)
  await expect(page.getByTestId('history-count')).toContainText('撤销 0')
})

test('选中后滚轮调权重（Shift 步长 0.25），连续滚动只记一步 undo，页面不滚', async ({ page }) => {
  const sky = chip(page, 'blue sky')
  await sky.click()
  await sky.hover()
  const viewport = page.getByTestId('editor-scroll').locator('[data-slot=scroll-area-viewport]')
  const scrollBefore = await viewport.evaluate((e) => e.scrollTop)
  for (let i = 0; i < 3; i++) {
    await sky.hover()
    await page.mouse.wheel(0, -100)
    await page.waitForTimeout(40)
  }
  await expect(sky.getByTestId('chip-weight')).toHaveText('1.15')
  await page.keyboard.down('Shift')
  await page.mouse.wheel(0, 100)
  await page.keyboard.up('Shift')
  await expect(sky.getByTestId('chip-weight')).toHaveText('0.9')
  await expect(exportBase(page)).toContainText('0.9::blue sky::')
  expect(await viewport.evaluate((e) => e.scrollTop)).toBe(scrollBefore)
  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+z`)
  await expect(sky.getByTestId('chip-weight')).toHaveCount(0)
})

async function settleAfterSelect(page: Page) {
  await expect(page.getByTestId('rec-chip').first()).toBeVisible()
  await page.waitForTimeout(400)
  await page.evaluate(() => new Promise<void>((res) => requestIdleCallback(() => res(), { timeout: 1000 })))
}

test('滚轮响应延迟 < 50ms，chip 宽度不抖', async ({ page }) => {
  await chip(page, 'blue sky').click()
  await settleAfterSelect(page)
  const r = await page.evaluate(async () => {
    const el = [...document.querySelectorAll('[data-testid=chip]')].find((e) => e.querySelector('.chip-text')?.textContent === 'blue sky')!
    const times: number[] = []
    const widths = new Set<number>()
    for (let i = 0; i < 14; i++) {
      const before = el.querySelector('[data-testid=chip-weight]')?.textContent
      const t0 = performance.now()
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
      await new Promise<void>((res) => {
        const tick = () => (el.querySelector('[data-testid=chip-weight]')?.textContent !== before ? res() : requestAnimationFrame(tick))
        tick()
      })
      times.push(performance.now() - t0)
      widths.add(Math.round(el.getBoundingClientRect().width))
    }
    return { max: Math.max(...times.slice(4)), widths: [...widths], times }
  })
  console.log(`滚轮最慢一次 ${r.max.toFixed(1)}ms，宽度 ${r.widths.join('/')}（每一下：${r.times.map((t) => t.toFixed(1)).join(' ')}）`)
  expect(r.max).toBeLessThan(50)
  expect(r.widths.length).toBe(1)
})

test('选中 tag（Inspector 打开）时滚轮调权重仍 < 50ms', async ({ page }) => {
  await chip(page, 'blue sky').click()
  await settleAfterSelect(page)
  const max = await page.evaluate(async () => {
    const el = [...document.querySelectorAll('[data-testid=chip]')].find((e) => e.querySelector('.chip-text')?.textContent === 'blue sky')!
    const input = document.querySelector<HTMLInputElement>('[data-testid=inspector-weight-input]')!
    const times: number[] = []
    for (let i = 0; i < 16; i++) {
      const before = input.value
      const t0 = performance.now()
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: i % 2 ? 100 : -100, bubbles: true, cancelable: true }))
      await new Promise<void>((res) => {
        const tick = () => (input.value !== before ? res() : requestAnimationFrame(tick))
        tick()
      })
      times.push(performance.now() - t0)
    }
    return Math.max(...times.slice(4))
  })
  console.log(`Inspector 打开时滚轮最慢一次 ${max.toFixed(1)}ms`)
  expect(max).toBeLessThan(50)
})

test('右键菜单：禁用 / 互动前缀 / 移到 / 权重预设', async ({ page }) => {
  const smile = chip(page, 'smile')
  await smile.click({ button: 'right' })
  const menu = page.getByTestId('chip-menu')
  for (const item of ['编辑', '权重', '禁用（不导出）', '移至', '互动前缀', '复制', '查看 wiki', '删除']) {
    await expect(menu.getByRole('menuitem', { name: item })).toBeVisible()
  }
  await menu.getByRole('menuitem', { name: '禁用（不导出）' }).click()
  await expect(smile).toHaveAttribute('data-disabled', '')
  await expect(exportBase(page)).not.toContainText('smile')

  const sky = chip(page, 'blue sky')
  await sky.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '互动前缀' }).hover()
  await page.getByRole('menuitemradio', { name: /source#/ }).click()
  await expect(sky.locator('.chip-prefix')).toHaveText('source#')

  await sky.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '移至' }).hover()
  await page.getByRole('menuitem', { name: '质量' }).click()
  await expect(chip(section(page, '质量'), 'blue sky')).toHaveCount(1)

  await chip(page, 'day').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '权重' }).hover()
  await page.getByRole('menuitem', { name: '-1', exact: true }).click()
  await expect(exportBase(page)).toContainText('-1::day::')
})

test('双击原地编辑，支持权重写法和整串', async ({ page }) => {
  await chip(page, 'smile').dblclick()
  const input = page.getByTestId('chip-edit')
  await expect(input).toBeFocused()
  await input.fill('1.3::grin::')
  await input.press('Enter')
  await expect(chip(page, 'grin').getByTestId('chip-weight')).toHaveText('1.3')
  await chip(page, 'grin').dblclick()
  await page.getByTestId('chip-edit').fill('grin, :d, teeth')
  await page.getByTestId('chip-edit').press('Enter')
  expect(await chipTexts(section(page, '主体'))).toEqual(['2girls', '1boy', 'multiple girls', 'looking at viewer', 'grin', ':d', 'teeth', 'cowboy shot'])
})

test('输入补全：Tab / ↓ 选候选；↵ 和逗号只在前缀补全时用候选，拼音 / 中文 ↵ 按原文；粘贴整串', async ({ page }) => {
  const sec = section(page, '主体')
  const input = sec.getByTestId('tag-input')
  const suggest = page.getByTestId('tag-suggest')
  await input.click()
  await input.pressSequentially('changfa', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('long hair')
  await input.press('Tab')
  await expect(chip(sec, 'long hair')).toHaveCount(1)
  await input.pressSequentially('changfa', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('long hair')
  await input.press('Enter')
  await expect(chip(sec, 'changfa')).toHaveCount(1)
  await expect(chip(sec, 'changfa')).toHaveAttribute('data-unknown', '')
  await input.pressSequentially('lanyan', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('blue eyes')
  await input.press('ArrowDown')
  await input.press('ArrowUp')
  await input.press('Enter')
  await expect(chip(sec, 'blue eyes')).toHaveCount(1)
  await expect(chip(sec, 'lanyan')).toHaveCount(0)
  await input.pressSequentially('closed ey', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('closed eyes')
  await input.press('Enter')
  await expect(chip(sec, 'closed eyes')).toHaveCount(1)
  await input.pressSequentially('hair orn', { delay: 20 })
  await expect(suggest).toBeVisible()
  await input.press(',')
  await expect(chip(sec, 'hair ornament')).toHaveCount(1)
  await input.pressSequentially('顶级', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('top aesthetic')
  await input.press('Enter')
  await expect(chip(sec, '顶级')).toHaveCount(1)

  await input.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text', '1.2::red ribbon, bow::, artist:wlop, mutual#hug')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(chip(sec, 'red ribbon').getByTestId('chip-weight')).toHaveText('1.2')
  await expect(chip(sec, 'wlop').locator('.chip-prefix')).toHaveText('artist:')
})

test('补全翻页：↓ 过最后一行 / PgDn PgUp / 滚轮翻页，页码，第 2 页 ↵ / Tab 选，打字回第 1 页', async ({ page }) => {
  const sec = section(page, '主体')
  const input = sec.getByTestId('tag-input')
  const suggest = page.getByTestId('tag-suggest')
  const pageNo = suggest.getByTestId('suggest-page')
  const options = suggest.getByRole('option')
  const highlighted = () => suggest.locator('[cmdk-item][data-selected=true] .tn-en').textContent()
  const caret = () => input.evaluate((el: HTMLInputElement) => [el.value, el.selectionStart, el.selectionEnd])
  await input.click()
  await input.pressSequentially('hair', { delay: 20 })
  await expect(pageNo).toHaveText('1 / 6')
  await expect(options).toHaveCount(10)
  // Results for the previous query can still be on screen with the same page count; wait until the list stops changing.
  const settle = async () => {
    let last = ''
    await expect.poll(async () => {
      const now = (await options.locator('.tn-en').allTextContents()).join('|')
      const same = now === last
      last = now
      return same
    }, { intervals: [250] }).toBe(true)
    return last.split('|')
  }
  const page1 = await settle()
  expect(await suggest.locator('[cmdk-list]').evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
  for (let i = 0; i < 9; i++) await input.press('ArrowDown')
  await expect.poll(highlighted).toBe(page1[9])
  await expect(pageNo).toHaveText('1 / 6')
  await input.press('ArrowDown')
  await expect(pageNo).toHaveText('2 / 6')
  await expect(options).toHaveCount(10)
  const page2 = await options.locator('.tn-en').allTextContents()
  expect(page2.some((n) => page1.includes(n))).toBe(false)
  await expect.poll(highlighted).toBe(page2[0])
  expect(await caret()).toEqual(['hair', 4, 4])
  await input.press('ArrowUp')
  await expect(pageNo).toHaveText('1 / 6')
  await expect.poll(highlighted).toBe(page1[9])
  await input.press('PageDown')
  await expect(pageNo).toHaveText('2 / 6')
  await expect.poll(highlighted).toBe(page2[0])
  await expect(suggest.locator('[data-page="2"]')).toHaveCSS('animation-name', 'enter')
  for (let i = 0; i < 5; i++) await input.press('PageDown')
  await expect(pageNo).toHaveText('6 / 6')
  await input.press('PageUp')
  await expect(pageNo).toHaveText('5 / 6')
  for (let i = 0; i < 5; i++) await input.press('PageUp')
  await expect(pageNo).toHaveText('1 / 6')
  expect(await caret()).toEqual(['hair', 4, 4])
  await input.press('ArrowUp')
  await expect(pageNo).toHaveText('6 / 6')
  await input.press('ArrowDown')
  await expect(pageNo).toHaveText('1 / 6')
  const scrollTop = await page.getByTestId('editor-scroll').evaluate((el) => el.scrollTop)
  const box = (await suggest.locator('[cmdk-list]').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 100)
  await expect(pageNo).toHaveText('2 / 6')
  await page.mouse.wheel(0, 100)
  await expect(pageNo).toHaveText('3 / 6')
  await page.mouse.wheel(0, -100)
  await expect(pageNo).toHaveText('2 / 6')
  expect(await page.getByTestId('editor-scroll').evaluate((el) => el.scrollTop)).toBe(scrollTop)
  await expect(input).toBeFocused()
  await page.mouse.move(2, 890)
  await input.press('ArrowDown')
  await expect.poll(highlighted).toBe(page2[1])
  await input.press('Enter')
  await expect(chip(sec, page2[1])).toHaveCount(1)
  await expect(input).toHaveValue('')
  await input.pressSequentially('hair', { delay: 20 })
  await expect(pageNo).toHaveText('1 / 6')
  await settle()
  await input.press('PageDown')
  await expect(pageNo).toHaveText('2 / 6')
  await input.press('Backspace')
  await expect(pageNo).toHaveText('1 / 6')
  await settle()
  await input.press('PageDown')
  await input.press('PageDown')
  await expect(pageNo).toHaveText('3 / 6')
  const third = (await highlighted())!
  await input.press('Tab')
  await expect(chip(sec, third)).toHaveCount(1)
  await input.pressSequentially('flowing', { delay: 20 })
  await expect(options.first()).toContainText('flowing')
  await expect(pageNo).toHaveCount(0)
})

test('双击编辑、替换框、随机区块的单独选择也翻页', async ({ page }) => {
  await chip(page, 'smile').dblclick()
  const edit = page.getByTestId('chip-edit')
  await edit.fill('hair')
  const es = page.getByTestId('chip-edit-suggest')
  await expect(es.getByTestId('suggest-page')).toHaveText('1 / 6')
  const foot = es.getByTestId('suggest-page').locator('..')
  expect((await foot.boundingBox())!.height).toBeLessThan(30)
  await edit.press('PageDown')
  await expect(es.getByTestId('suggest-page')).toHaveText('2 / 6')
  await expect(edit).toHaveValue('hair')
  await edit.press('Escape')
  await chip(page, 'cherry blossoms').click()
  const replace = inspector(page).getByTestId('replace-input')
  await replace.fill('hair')
  const rs = page.getByTestId('replace-suggest')
  await expect(rs.getByTestId('suggest-page')).toHaveText(/^1 \/ \d+$/)
  await expect(rs.getByRole('option')).toHaveCount(10)
  const listH = () => rs.locator('[cmdk-list]').evaluate((el) => el.getBoundingClientRect().height)
  const fullH = await listH()
  await replace.press('PageDown')
  await expect(rs.getByTestId('suggest-page')).toHaveText(/^2 \/ /)
  for (let i = 0; i < 8; i++) await replace.press('PageDown')
  await expect(rs.getByTestId('suggest-page')).toHaveText(/^(\d+) \/ \1$/)
  expect(await rs.getByRole('option').count()).toBeLessThan(10)
  expect(await listH()).toBe(fullH)
  await replace.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(inspector(page)).toHaveCount(0)
  const subj = (await section(page, '主体').boundingBox())!
  await dragRandomRow(page, 'artist', { x: subj.x + 220, y: subj.y + subj.height - 8 })
  await randomSection(page).locator('.section-head').click({ position: { x: 160, y: 8 } })
  const pick = page.getByTestId('scope-pick-input')
  await pick.click()
  await pick.pressSequentially('ka', { delay: 20 })
  const ps = page.getByTestId('tag-suggest')
  await expect(ps.getByTestId('suggest-page')).toHaveText(/^1 \/ [2-6]$/)
  const firstArtist = await ps.locator('[cmdk-item][data-selected=true] .tn-en').textContent()
  await pick.press('ArrowDown')
  await expect(ps.locator('[cmdk-item][data-selected=true] .tn-en')).not.toHaveText(firstArtist!)
  await pick.press('PageDown')
  await expect(ps.getByTestId('suggest-page')).toHaveText(/^2 \/ /)
  await expect(pick).toHaveValue('ka')
})

test('Text: 文字渲染：整段一个 chip（逗号不拆），导出排在框的最后，没有权重入口', async ({ page }) => {
  const sec = section(page, '主体')
  const input = sec.getByTestId('tag-input')
  await input.click()
  await input.pressSequentially('Text: Hello, world', { delay: 15 })
  await expect(input).toHaveValue('Text: Hello, world')
  await expect(page.getByTestId('tag-suggest')).toHaveCount(0)
  await input.press('Enter')
  const t = chip(sec, 'Hello, world')
  await expect(t.locator('.chip-prefix')).toHaveText('Text:')
  await expect.poll(() => ownText(page)).toMatch(/, absurdres, Text: Hello, world$/)

  await section(page, '场景').getByTestId('tag-input').evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text', 'sign, Text: Open,\n\nclosed')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(chip(section(page, '场景'), 'sign')).toHaveCount(1)
  expect(await ownText(page)).toMatch(/, absurdres, Text: Hello, world\n\nOpen,\n\nclosed$/)

  await t.click()
  await expect(inspector(page).getByTestId('inspector-category')).toHaveText('文字渲染')
  await expect(inspector(page).getByTestId('inspector-weight')).toHaveCount(0)
  await t.hover()
  await page.mouse.wheel(0, -100)
  await expect(t.getByTestId('chip-weight')).toHaveCount(0)
  await t.click({ button: 'right' })
  const menu = page.getByTestId('chip-menu')
  await expect(menu.getByRole('menuitem', { name: '编辑' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '权重' })).toHaveCount(0)
  await expect(menu.getByRole('menuitem', { name: '互动前缀' })).toHaveCount(0)
  await page.keyboard.press('Escape')

  await t.dblclick()
  await page.getByTestId('chip-edit').fill('Text: Hi, there')
  await page.getByTestId('chip-edit').press('Enter')
  await expect(chip(sec, 'Hi, there').locator('.chip-prefix')).toHaveText('Text:')
  await page.screenshot({ path: `${SHOTS}/text-render.png` })
})

test('Text: 多行编辑：空行保留，Shift+↵ 换行、↵ 完成、Esc 取消，邻居不跟着往下跳', async ({ page }) => {
  const sec = section(page, '场景')
  await sec.getByTestId('tag-input').evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text', 'Text: Open,\n\nclosed')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  const id = await sec.getByTestId('chip').filter({ hasText: 'Open,' }).getAttribute('data-chip-id')
  const t = page.locator(`[data-chip-id="${id}"]`)
  const neighbor = chip(sec, 'depth of field')
  const y0 = (await neighbor.boundingBox())!.y
  await t.dblclick()
  const ed = page.getByTestId('chip-edit')
  await expect(ed).toBeFocused()
  expect(await ed.evaluate((el) => el.tagName)).toBe('TEXTAREA')
  await expect(ed).toHaveValue('Text: Open,\n\nclosed')
  await expect(t).toHaveAttribute('data-multiline', '')
  await ed.press('ArrowRight')
  await ed.press('ArrowUp')
  await ed.press('ArrowDown')
  await ed.press('End')
  await ed.pressSequentially('!')
  await ed.press('Shift+Enter')
  await ed.pressSequentially('Bye')
  expect((await t.boundingBox())!.height).toBeGreaterThan(60)
  expect(Math.abs((await neighbor.boundingBox())!.y - y0)).toBeLessThan(1)
  await ed.press('Enter')
  await expect(page.getByTestId('chip-edit')).toHaveCount(0)
  expect(await ownText(page)).toMatch(/, absurdres, Text: Open,\n\nclosed!\nBye$/)
  await expect(t).not.toHaveAttribute('data-multiline', '')
  expect((await t.boundingBox())!.height).toBeLessThan(30)

  await t.dblclick()
  await page.getByTestId('chip-edit').pressSequentially('x')
  await page.getByTestId('chip-edit').press('Escape')
  expect(await ownText(page)).toMatch(/Text: Open,\n\nclosed!\nBye$/)
  await page.keyboard.press(`${mod}+z`)
  expect(await ownText(page)).toMatch(/Text: Open,\n\nclosed$/)

  await t.dblclick()
  await page.getByTestId('chip-edit').fill(`Text: ${'a very long line of words '.repeat(12)}`)
  const sb = (await sec.boundingBox())!
  const eb = (await t.boundingBox())!
  expect(eb.x + eb.width).toBeLessThanOrEqual(sb.x + sb.width)
  expect(eb.height).toBeGreaterThan(40)
  await page.screenshot({ path: `${SHOTS}/text-render-edit-long.png` })
  await page.getByTestId('chip-edit').press('Escape')
})

test('拖 chip：同 section 换位 / 跨 section / base → 角色框，各一步 undo', async ({ page }) => {
  const main = section(page, '主体')
  await drag(page, chip(main, 'cowboy shot'), chip(main, 'multiple girls'), { dx: -10 })
  const texts = await chipTexts(main)
  expect(texts.indexOf('cowboy shot')).toBeLessThan(texts.indexOf('looking at viewer'))
  await expect(page.getByTestId('history-count')).toContainText('撤销 1')

  await drag(page, chip(page, 'blue sky'), chip(main, 'smile'))
  await expect(chip(main, 'blue sky')).toHaveCount(1)
  await page.keyboard.press(`${mod}+z`)
  await expect(chip(section(page, '场景'), 'blue sky')).toHaveCount(1)

  const charSec = page.getByTestId('character').first().getByTestId('section').first()
  await page.getByTestId('editor-scroll').locator('[data-slot=scroll-area-viewport]').evaluate((e) => (e.scrollTop = 300))
  await page.waitForTimeout(100)
  await drag(page, chip(page, 'absurdres'), chip(charSec, 'elf'))
  await expect(chip(charSec, 'absurdres')).toHaveCount(1)
})

test('拖 chip 中：浮层 + 插入线，邻居不动；Esc 取消', async ({ page }) => {
  const neighbor = chip(page, 'multiple girls')
  const nb = (await neighbor.boundingBox())!
  const target = (await chip(page, 'smile').boundingBox())!
  const a = (await chip(page, 'blue sky').boundingBox())!
  await page.mouse.move(a.x + 10, a.y + 10)
  await page.mouse.down()
  await page.mouse.move(a.x + 40, a.y + 30, { steps: 8 })
  await page.mouse.move(target.x + 6, target.y + target.height / 2, { steps: 12 })
  await page.waitForTimeout(120)
  await expect(page.locator('.chip[data-overlay]')).toBeVisible()
  await expect(chip(page, 'smile')).toHaveAttribute('data-drop', 'before')
  expect(await neighbor.boundingBox()).toEqual(nb)
  await page.screenshot({ path: `${SHOTS}/dragging.png`, clip: { x: 296, y: 80, width: 790, height: 380 } })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(chip(section(page, '场景'), 'blue sky')).toHaveCount(1)
  await expect(page.getByTestId('history-count')).toContainText('撤销 0')
})

test('拖 chip 进空 section', async ({ page }) => {
  await page.getByTestId('box-base.prompt').getByTestId('add-section').click()
  const empty = section(page, '新区块')
  await drag(page, chip(page, 'smile'), empty.getByTestId('tag-input'))
  await expect(chip(empty, 'smile')).toHaveCount(1)
})

async function grab(page: Page, from: Locator) {
  const a = (await from.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 6, a.y + a.height / 2 + 1, { steps: 3 })
  await page.waitForFunction(() => !!document.documentElement.dataset.dnd, null, { timeout: 2000 })
}
const MAIN = ['2girls', '1boy', 'multiple girls', 'looking at viewer', 'smile', 'cowboy shot']

test('同区块实时让位：碰到邻居就换位（不用过中线），邻居滑开、不画插入线；松手一步撤销，Esc 滑回去', async ({ page }) => {
  const main = section(page, '主体')
  expect(await chipTexts(main)).toEqual(MAIN)
  const smile = (await chip(main, 'smile').boundingBox())!
  await grab(page, chip(main, 'looking at viewer'))
  await page.mouse.move(smile.x + smile.width * 0.12, smile.y + smile.height / 2, { steps: 8 })
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'multiple girls', 'smile', 'looking at viewer', 'cowboy shot'])
  const s2 = (await chip(main, 'smile').boundingBox())!
  const l2 = (await chip(main, 'looking at viewer').boundingBox())!
  expect(s2.y < l2.y - 4 || (Math.abs(s2.y - l2.y) < 4 && s2.x < l2.x)).toBe(true)
  expect(s2.x !== smile.x || s2.y !== smile.y).toBe(true)
  await expect(page.locator('.chip[data-drop]')).toHaveCount(0)
  await expect(page.getByTestId('history-count')).toContainText('撤销 0')
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'multiple girls', 'smile', 'looking at viewer', 'cowboy shot'])
  await expect(page.getByTestId('history-count')).toContainText('撤销 1')
  await expect(exportBase(page)).toContainText('multiple girls, smile, looking at viewer')

  const mg = (await chip(main, 'multiple girls').boundingBox())!
  await grab(page, chip(main, 'cowboy shot'))
  await page.mouse.move(mg.x + mg.width * 0.8, mg.y + mg.height / 2, { steps: 5 })
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'cowboy shot', 'multiple girls', 'smile', 'looking at viewer'])
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'multiple girls', 'smile', 'looking at viewer', 'cowboy shot'])
  await expect(page.getByTestId('history-count')).toContainText('撤销 1')

  await grab(page, chip(main, 'cowboy shot'))
  await page.mouse.move(mg.x + mg.width * 0.8, mg.y + mg.height / 2, { steps: 5 })
  await page.waitForTimeout(250)
  expect((await chipTexts(main)).indexOf('cowboy shot')).toBe(2)
  const exp = (await page.getByTestId('export-base.prompt').boundingBox())!
  await page.mouse.move(exp.x + exp.width / 2, exp.y + exp.height / 2, { steps: 8 })
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'multiple girls', 'smile', 'looking at viewer', 'cowboy shot'])
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await chipTexts(main)).toEqual(['2girls', '1boy', 'multiple girls', 'smile', 'looking at viewer', 'cowboy shot'])
  await expect(page.getByTestId('history-count')).toContainText('撤销 1')
})

test('同区块实时让位：沿两行来回慢慢扫，每个邻居只换一次（换行处不来回跳），扫回原处顺序复原', async ({ page }) => {
  const scene = section(page, '场景')
  const names = await chipTexts(scene)
  const rects = await Promise.all(names.map(async (t) => (await chip(scene, t).boundingBox())!))
  const first = rects[0]
  const rows = [...new Set(rects.map((r) => Math.round(r.y)))].sort((a, b) => a - b)
  expect(rows.length).toBe(2)
  const rowEnd = Math.max(...rects.filter((r) => Math.round(r.y) === rows[0]).map((r) => r.x + r.width))
  const row2End = Math.max(...rects.filter((r) => Math.round(r.y) === rows[1]).map((r) => r.x + r.width))
  const y1 = rows[0] + first.height / 2
  const y2 = rows[1] + first.height / 2
  await grab(page, chip(scene, names[0]))
  const seen: string[] = []
  const snap = async () => {
    const o = (await chipTexts(scene)).join('|')
    if (seen[seen.length - 1] !== o) seen.push(o)
  }
  await snap()
  const sweep = async (y: number, from: number, to: number) => {
    const dir = Math.sign(to - from)
    for (let x = from; dir > 0 ? x <= to : x >= to; x += 4 * dir) {
      await page.mouse.move(x, y)
      await snap()
    }
  }
  await sweep(y1, first.x + 20, rowEnd + 8)
  await sweep(y2, first.x, row2End + 8)
  await sweep(y2, row2End + 8, first.x)
  await sweep(y1, rowEnd + 8, first.x)
  expect(seen.length - 1).toBe(2 * (names.length - 1))
  expect(seen[seen.length - 1]).toBe(names.join('|'))
  await page.keyboard.press('Escape')
  await page.mouse.up()
})

test('多选：Ctrl+点击加 / 减，Shift+点击同区块连选（之前选的不留），Esc 清空；多选时推荐收起，Ctrl 点也不展开', async ({ page }) => {
  const selected = page.locator('.chip[data-selected]')
  await chip(page, 'smile').click({ modifiers: ['Control'] })
  await expect(inspector(page)).toBeVisible()
  await expect(page.locator('.section[data-focused]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('assistant')).toHaveAttribute('data-mode', 'library')

  await chip(page, 'smile').click()
  await expect(recs(page)).toBeVisible()
  await chip(page, 'outdoors').click({ modifiers: ['Control'] })
  await expect(selected).toHaveCount(2)
  await expect(page.getByTestId('multi-inspector')).toContainText('选中 2 个 tag')
  await expect(page.getByTestId('multi-meta')).toContainText('主体')
  await expect(page.getByTestId('multi-meta')).toContainText('场景')
  await expect(page.locator('[data-testid=section-recs], [data-testid=section-recs-closing]')).toHaveCount(0)
  await expect(page.locator('.section[data-focused]')).toHaveCount(0)
  await expect(page.getByTestId('status-hint')).toHaveAttribute('data-state', 'multi')
  await chip(page, 'masterpiece').click({ modifiers: ['Control'] })
  await expect(selected).toHaveCount(3)
  await page.waitForTimeout(600)
  await expect(page.locator('[data-testid=section-recs], [data-testid=section-recs-closing]')).toHaveCount(0)
  await chip(page, 'outdoors').click({ modifiers: ['Control'] })
  await expect(selected).toHaveCount(2)
  await expect(chip(page, 'outdoors')).not.toHaveAttribute('data-selected', '')
  await chip(page, 'absurdres').click({ modifiers: ['Shift'] })
  await expect(selected).toHaveCount(3)
  for (const t of ['masterpiece', 'high complexity', 'absurdres']) await expect(chip(page, t)).toHaveAttribute('data-selected', '')
  await expect(chip(page, 'smile')).not.toHaveAttribute('data-selected', '')
  await chip(page, 'high complexity').click()
  await expect(selected).toHaveCount(1)
  await chip(page, 'absurdres').click({ modifiers: ['Shift'] })
  await expect(selected).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await expect(page.getByTestId('assistant')).toHaveAttribute('data-mode', 'library')
})

test('多选：滚轮各自 ±（保留差值），面板 − / + / 输入 / 预设 = 全部设成一样，禁用，Del 一起删、一步撤销', async ({ page }) => {
  const wOf = (t: string) => chip(page, t).locator('[data-testid=chip-weight]')
  await chip(page, 'cherry blossoms').click()
  await chip(page, 'light particles').click({ modifiers: ['Control'] })
  await chip(page, 'outdoors').click({ modifiers: ['Control'] })
  await chip(page, 'outdoors').hover()
  await page.mouse.wheel(0, -100)
  await expect(wOf('cherry blossoms')).toHaveText('1.25')
  await expect(wOf('light particles')).toHaveText('0.85')
  await expect(wOf('outdoors')).toHaveText('1.05')
  await expect(page.getByTestId('multi-weight-range')).toHaveText('0.85 – 1.25')
  await expect(page.getByTestId('multi-weight-input')).toHaveValue('')
  await expect(page.getByTestId('multi-weight-input')).toHaveAttribute('placeholder', '混合')
  await page.getByTestId('multi-weight-down').click()
  await expect(wOf('cherry blossoms')).toHaveText('1.2')
  await expect(wOf('light particles')).toHaveText('0.8')
  await expect(wOf('outdoors')).toHaveCount(0)
  await page.getByTestId('multi-weight-preset').filter({ hasText: '1.5' }).click()
  for (const t of ['cherry blossoms', 'light particles', 'outdoors']) await expect(wOf(t)).toHaveText('1.5')
  await expect(page.getByTestId('multi-weight-input')).toHaveValue('1.50')
  await expect(page.getByTestId('multi-weight-range')).toHaveCount(0)
  await page.getByTestId('multi-weight-input').fill('0.9')
  await page.getByTestId('multi-weight-input').press('Enter')
  for (const t of ['cherry blossoms', 'light particles', 'outdoors']) await expect(wOf(t)).toHaveText('0.9')
  await page.getByTestId('multi-toggle-disabled').click()
  for (const t of ['cherry blossoms', 'light particles', 'outdoors']) await expect(chip(page, t)).toHaveAttribute('data-disabled', '')
  await expect(page.getByTestId('multi-toggle-disabled')).toContainText('启用')
  const n = await page.getByTestId('chip').count()
  const past = Number((await page.getByTestId('history-count').textContent())!.match(/撤销 (\d+)/)![1])
  await page.keyboard.press('Delete')
  await expect(page.getByTestId('chip')).toHaveCount(n - 3)
  await expect(page.getByTestId('history-count')).toContainText(`撤销 ${past + 1}`)
  await expect(page.getByTestId('assistant')).toHaveAttribute('data-mode', 'library')
  await page.keyboard.press(`${mod}+z`)
  await expect(page.getByTestId('chip')).toHaveCount(n)
})

test('多选：右键作用于整组；提取为新区块（跨区块，插在第一个所在区块后面，按文档先后，选中新区块，一步撤销）', async ({ page }) => {
  await chip(page, 'smile').click()
  await chip(page, 'outdoors').click({ modifiers: ['Control'] })
  await chip(page, 'cowboy shot').click({ modifiers: ['Control'] })
  await chip(page, 'outdoors').click({ button: 'right' })
  await expect(page.getByTestId('chip-menu-group')).toHaveText('3 个 tag')
  await page.getByRole('menuitem', { name: /禁用/ }).click()
  for (const t of ['smile', 'outdoors', 'cowboy shot']) await expect(chip(page, t)).toHaveAttribute('data-disabled', '')
  await expect(page.locator('.chip[data-selected]')).toHaveCount(3)
  await expect(page.getByTestId('chip-menu')).toHaveCount(0) // Radix retains menu-item focus during its exit animation; wait before sending editor shortcuts.
  await page.keyboard.press(`${mod}+z`)
  await expect(chip(page, 'smile')).not.toHaveAttribute('data-disabled', '')
  await chip(page, 'day').click({ button: 'right' })
  await expect(page.getByTestId('chip-menu')).toBeVisible()
  await expect(page.getByTestId('chip-menu-group')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('chip-menu')).toHaveCount(0)
  await expect(page.locator('.chip[data-selected]')).toHaveCount(3)

  const past = Number((await page.getByTestId('history-count').textContent())!.match(/撤销 (\d+)/)![1])
  await chip(page, 'smile').click({ button: 'right' })
  await page.getByTestId('chip-menu-extract').click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '新区块', '场景', '画师', '质量'])
  expect(await chipTexts(section(page, '新区块'))).toEqual(['smile', 'cowboy shot', 'outdoors'])
  expect(await chipTexts(section(page, '主体'))).toEqual(['2girls', '1boy', 'multiple girls', 'looking at viewer'])
  await expect(page.getByTestId('section-inspector-name')).toHaveValue('新区块')
  await expect(section(page, '新区块')).toHaveAttribute('data-selected', '')
  await expect(page.getByTestId('history-count')).toContainText(`撤销 ${past + 1}`)
  await page.keyboard.press(`${mod}+z`)
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
  expect(await chipTexts(section(page, '主体'))).toEqual(MAIN)

  await chip(page, 'day').click()
  await chip(page, 'masterpiece').click({ modifiers: ['Control'] })
  await page.getByTestId('multi-extract').click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '新区块', '画师', '质量'])
  expect(await chipTexts(section(page, '新区块'))).toEqual(['day', 'masterpiece'])
})

test('多选：拖其中一个 = 整组走（浮层写几个，其他成员原位变淡），落到别的区块按文档先后排；同区块里也整组走', async ({ page }) => {
  await chip(page, 'smile').click()
  await chip(page, 'blue sky').click({ modifiers: ['Control'] })
  await chip(page, '2girls').click({ modifiers: ['Control'] })
  const target = (await chip(page, 'masterpiece').boundingBox())!
  await grab(page, chip(page, 'blue sky'))
  await page.mouse.move(target.x + target.width * 0.75, target.y + target.height / 2, { steps: 14 })
  await page.waitForTimeout(150)
  await expect(page.getByTestId('drag-count')).toHaveText('3')
  await expect(page.locator('.chip[data-ghost]')).toHaveCount(2)
  expect(await chipTexts(section(page, '场景'))).toEqual(['outdoors', 'cherry blossoms', 'petals', 'blue sky', 'cloud', 'day', 'depth of field', 'light particles'])
  await expect(chip(page, 'masterpiece')).toHaveAttribute('data-drop', 'after')
  await page.mouse.up()
  await page.waitForTimeout(300)
  expect(await chipTexts(section(page, '质量'))).toEqual(['very aesthetic', 'masterpiece', '2girls', 'smile', 'blue sky', 'high complexity', 'absurdres'])
  await expect(page.locator('.chip[data-selected]')).toHaveCount(3)
  await expect(page.locator('.chip[data-ghost]')).toHaveCount(0)
  await page.keyboard.press(`${mod}+z`)
  expect(await chipTexts(section(page, '主体'))).toEqual(MAIN)

  await page.keyboard.press('Escape')
  await chip(page, '2girls').click()
  await chip(page, 'smile').click({ modifiers: ['Control'] })
  const cs0 = (await chip(page, 'cowboy shot').boundingBox())!
  await grab(page, chip(page, 'smile'))
  await page.mouse.move(cs0.x + cs0.width / 2, cs0.y + cs0.height / 2, { steps: 8 })
  await page.waitForTimeout(200)
  const cs = (await chip(page, 'cowboy shot').boundingBox())!
  await page.mouse.move(cs.x + cs.width * 0.75, cs.y + cs.height / 2, { steps: 4 })
  await page.waitForTimeout(250)
  await page.mouse.up()
  await page.waitForTimeout(250)
  expect(await chipTexts(section(page, '主体'))).toEqual(['1boy', 'multiple girls', 'looking at viewer', 'cowboy shot', '2girls', 'smile'])
})

test('区块排序：卡片跟着指针走，不出自己的框、不滚页面，一步 undo', async ({ page }) => {
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
  const viewport = page.getByTestId('editor-scroll').locator('[data-slot=scroll-area-viewport]')
  const h = (await section(page, '质量').getByTestId('section-handle').boundingBox())!
  const list = (await page.locator('[data-box-list="base.prompt"]').boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  const tops: number[] = []
  for (let y = h.y; y > 5; y -= 12) {
    await page.mouse.move(h.x + h.width / 2, y)
    await page.waitForTimeout(16)
    tops.push((await section(page, '质量').boundingBox())!.y)
  }
  await page.screenshot({ path: `${SHOTS}/section-reorder.png`, clip: { x: 296, y: 80, width: 790, height: 520 } })
  for (let i = 1; i < tops.length; i++) expect(Math.abs(tops[i] - tops[i - 1])).toBeLessThan(40)
  expect(Math.min(...tops)).toBeGreaterThanOrEqual(list.y - 2)
  expect(await viewport.evaluate((e) => e.scrollTop)).toBe(0)
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await sectionNames(page, 'base.prompt')).toEqual(['质量', '主体', '场景', '画师'])
  expect(await viewport.evaluate((e) => e.scrollTop)).toBe(0)
  await expect(page.getByTestId('history-count')).toContainText('撤销 1')
  await page.keyboard.press(`${mod}+z`)
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
})

test('区块头部：文本切换 · ⋯ · 开关 一排（没有折叠）；⋯ 里移到 / 存为模板 / 删除（要确认）后撤销', async ({ page }) => {
  const scene = section(page, '场景')
  const text = (await scene.getByTestId('section-text-toggle').boundingBox())!
  const more = (await scene.getByTestId('section-more').boundingBox())!
  const sw = (await scene.getByTestId('section-enabled').boundingBox())!
  expect(more.x).toBeGreaterThan(text.x)
  expect(sw.x).toBeGreaterThan(more.x)
  expect(Math.abs(more.y + more.height / 2 - (sw.y + sw.height / 2))).toBeLessThan(1.5)
  await expect(scene.getByTestId('section-collapse')).toHaveCount(0)
  await expect(scene.getByTestId('section-mute')).toHaveCount(0)

  await scene.getByTestId('section-more').click()
  await expect(page.getByTestId('save-template')).toBeDisabled()
  await page.getByTestId('save-template').locator('..').hover()
  await expect(page.getByRole('tooltip')).toHaveText(/^与模板「.+」相同$/)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await section(page, '主体').getByTestId('section-more').click()
  await page.getByTestId('save-template').click()
  await expect(templateRow(page, '主体')).toHaveCount(1)
  await expect(page.getByRole('menu')).toHaveCount(0)

  await scene.getByTestId('section-more').click()
  await page.getByRole('menuitem', { name: '移至' }).hover()
  await page.getByRole('menuitem', { name: '负面 UC' }).click()
  expect(await sectionNames(page, 'base.uc')).toContain('场景')

  await section(page, '场景').getByTestId('section-more').click()
  await page.getByRole('menuitem', { name: '删除区块' }).click()
  await page.getByTestId('confirm-ok').click()
  await expect(section(page, '场景')).toHaveCount(0)
  await page.locator('[data-sonner-toast]').getByRole('button', { name: '撤销' }).click()
  await expect(section(page, '场景')).toHaveCount(1)
})

const recs = (page: Page) => page.getByTestId('section-recs')
async function recNames(page: Page) {
  await expect(recs(page).getByTestId('rec-chip').first()).toBeVisible()
  return recs(page).getByTestId('rec-chip').locator('.chip-text').allTextContents()
}
async function clickSectionBlank(page: Page, name: string) {
  await section(page, name).scrollIntoViewIfNeeded()
  const b = (await section(page, name).boundingBox())!
  await page.mouse.click(b.x + b.width * 0.6, b.y + 14)
}
async function expectRecsInside(page: Page, name: string) {
  const sec = section(page, name)
  await expect(sec.getByTestId('section-recs')).toHaveCount(1)
  // The card above may still be closing its tray and pushing this card; measure card and tray together until the layout stops moving.
  const measure = () => sec.evaluate((el) => {
    const c = el.getBoundingClientRect()
    const t = el.querySelector('[data-testid=section-recs]')!.getBoundingClientRect()
    return { card: { x: c.x, y: c.y, width: c.width, height: c.height }, tray: { x: t.x, y: t.y, width: t.width, height: t.height } }
  })
  let last = ''
  let m = await measure()
  await expect.poll(async () => {
    m = await measure()
    const now = JSON.stringify(m)
    const same = now === last
    last = now
    return same
  }, { intervals: [150] }).toBe(true)
  const { card, tray } = m
  expect(tray.x).toBeGreaterThanOrEqual(card.x)
  expect(tray.x + tray.width).toBeLessThanOrEqual(card.x + card.width + 0.5)
  expect(tray.y).toBeGreaterThan(card.y + 20)
  expect(Math.abs(tray.y + tray.height - (card.y + card.height))).toBeLessThanOrEqual(2)
}
const sectionChipTexts = (page: Page, name: string) => chipTexts(section(page, name))

test('推荐不在左栏：初始只有区块模板库，编辑器里也没有展开的推荐', async ({ page }) => {
  await expect(page.getByTestId('assistant')).not.toContainText('推荐')
  await expect(page.getByTestId('panel-recommend')).toHaveCount(0)
  await expect(page.getByTestId('template-library')).toBeVisible()
  await expect(recs(page)).toHaveCount(0)
})

test('点区块 → 卡片底部展开基于这个区块的推荐；换一个区块，旧的收起', async ({ page }) => {
  const artistTop = (await section(page, '画师').boundingBox())!.y
  await clickSectionBlank(page, '场景')
  await expect(section(page, '场景')).toHaveAttribute('data-selected', '')
  await expect(recs(page)).toHaveCount(1)
  await expect(recs(page)).toHaveAttribute('data-mode', 'section')
  await expect(recs(page).getByTestId('rec-chip').first()).toBeVisible()
  await expectRecsInside(page, '场景')
  expect((await section(page, '画师').boundingBox())!.y).toBeGreaterThan(artistTop + 40)
  const names = await recNames(page)
  expect(names.length).toBeGreaterThan(15)
  expect(names.length).toBeLessThanOrEqual(30)
  const have = await sectionChipTexts(page, '场景')
  expect(names.filter((n) => have.includes(n))).toEqual([])
  expect(names).toEqual(expect.arrayContaining(['sky', 'sunlight']))
  for (const bad of ['blurry', 'night', 'indoors']) expect(names).not.toContain(bad)
  await expect(recs(page).getByTestId('section-recs-more')).toHaveCount(0)
  await expect(recs(page).locator('.section-recs-head').getByTestId('section-recs-next')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/recs-scene.png` })

  await clickSectionBlank(page, '质量')
  await expect(recs(page)).toHaveCount(1)
  await expect(recs(page)).toHaveAttribute('data-for', (await section(page, '质量').getAttribute('data-section-id'))!)
  await expect(section(page, '场景')).not.toHaveAttribute('data-focused', '')
  await expectRecsInside(page, '质量')
  const qn = await recNames(page)
  expect(qn).toContain('best quality')
  for (const bad of ['lowres', 'worst quality', 'sky']) expect(qn).not.toContain(bad)
})

test('三种选中状态：区块 → 区块 Inspector；tag → tag Inspector；点外部空白 / Esc → 区块库', async ({ page }) => {
  await clickSectionBlank(page, '质量')
  await expect(page.getByTestId('section-inspector')).toBeVisible()
  await expect(page.getByTestId('section-inspector-name')).toHaveValue('质量')
  await expect(section(page, '质量')).toHaveAttribute('data-selected', '')
  await expect(recs(page)).toHaveAttribute('data-mode', 'section')
  await chip(page, 'very aesthetic').click()
  await expect(page.getByTestId('inspector-panel')).toBeVisible()
  await expect(page.getByTestId('section-inspector')).toHaveCount(0)
  await expect(section(page, '质量')).toHaveAttribute('data-focused', '')
  await expect(section(page, '质量')).not.toHaveAttribute('data-selected', '')
  await expect(recs(page)).toHaveAttribute('data-mode', 'tag')
  await expect(recs(page).getByTestId('section-recs-title')).toContainText('very aesthetic')
  const tb = (await recs(page).getByTestId('section-recs-title').boundingBox())!
  await page.mouse.click(tb.x + tb.width + 30, tb.y + tb.height / 2)
  await expect(page.getByTestId('inspector-panel')).toBeVisible()
  await clickSectionBlank(page, '质量')
  await expect(page.getByTestId('section-inspector')).toBeVisible()
  await expect(recs(page)).toHaveAttribute('data-mode', 'section')
  await page.getByTestId('box-base.prompt').locator('header .label-caps').click()
  await expect(recs(page)).toHaveCount(0)
  await expect(page.locator('[data-testid=section][data-focused]')).toHaveCount(0)
  await expect(page.getByTestId('template-library')).toBeVisible()
  await chip(page, 'smile').click()
  await expect(section(page, '主体')).toHaveAttribute('data-focused', '')
  await expect(recs(page)).toHaveAttribute('data-for', (await section(page, '主体').getAttribute('data-section-id'))!)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('section-inspector')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(recs(page)).toHaveCount(0)
  await expect(page.getByTestId('template-library')).toBeVisible()
})

test('选中框：区块和 tag 同一套写法（自己的颜色往里描 2px，不外扩、没有光晕），meta 类 chip 上也明显', async ({ page }) => {
  const settled = (l: Locator) => l.evaluate(async (el) => (await Promise.all(el.getAnimations().map((a) => a.finished)), true))
  const style = (l: Locator) => l.evaluate((el) => { const cs = getComputedStyle(el); return { shadow: cs.boxShadow, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineOffset}`, outlineColor: cs.outlineColor, border: cs.borderTopColor, fg: cs.color } })
  const base = (await style(section(page, '质量'))).shadow
  await clickSectionBlank(page, '质量')
  await settled(section(page, '质量'))
  const sel = (await style(section(page, '质量'))).shadow
  expect(sel.endsWith(`, ${base}`)).toBe(true)
  expect(sel.slice(0, -base.length - 2)).toMatch(/^\S+.* 0px 0px 0px 1px inset$/)
  await chip(page, 'high complexity').click()
  const c = chip(page, 'high complexity')
  await settled(c)
  const st = await style(c)
  expect(st.shadow).toBe('none')
  expect(st.outline).toBe('solid 1px -2px')
  expect(st.border).toBe(st.fg)
  expect(st.outlineColor).toBe(st.fg)
  await settled(section(page, '质量'))
  expect((await style(section(page, '质量'))).shadow).toBe(base)
  await section(page, '质量').screenshot({ path: `${SHOTS}/select-meta-chip.png` })
})

test('按 tag 推荐：和它搭配的 tag，加在它后面，连点几个依次排开；区块里有 day 不推 night', async ({ page }) => {
  await chip(page, 'cherry blossoms').click()
  await expect(recs(page)).toHaveAttribute('data-mode', 'tag')
  const names = await recNames(page)
  expect(names.length).toBeGreaterThanOrEqual(5)
  for (const bad of ['night', 'full moon', 'indoors', 'cherry blossoms', 'petals']) expect(names).not.toContain(bad)
  const [a, b] = names
  await recs(page).getByTestId('rec-chip').filter({ has: page.locator('.chip-text').getByText(a, { exact: true }) }).click()
  await recs(page).getByTestId('rec-chip').filter({ has: page.locator('.chip-text').getByText(b, { exact: true }) }).click()
  const texts = await sectionChipTexts(page, '场景')
  const i = texts.indexOf('cherry blossoms')
  expect(texts.slice(i, i + 3)).toEqual(['cherry blossoms', a, b])
  await expect(chip(page, 'cherry blossoms')).toHaveAttribute('data-selected', '')
  await section(page, '场景').screenshot({ path: `${SHOTS}/recs-by-tag.png` })
})

test('选中的 tag 被禁用：退回按整个区块推荐', async ({ page }) => {
  await chip(page, 'cloud').click()
  await expect(recs(page)).toHaveAttribute('data-mode', 'section')
})

test('点推荐 → 只加进当前区块，导出同步，推荐刷新；推荐面板本身不导出', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  const others = await sectionChipTexts(page, '主体')
  const name = (await recNames(page))[0]
  expect(await chipTexts(page.getByTestId('box-base.prompt'))).not.toContain(name)
  await recs(page).getByTestId('rec-chip').first().click()
  expect(await sectionChipTexts(page, '场景')).toContain(name)
  expect(await sectionChipTexts(page, '主体')).toEqual(others)
  await expect(exportBase(page)).toContainText(`, ${name}`)
  await expect(recs(page).getByTestId('rec-chip').filter({ has: page.locator('.chip-text').getByText(name, { exact: true }) })).toHaveCount(0)
  await page.keyboard.press(`${mod}+z`)
  expect(await sectionChipTexts(page, '场景')).not.toContain(name)
})

test('空推荐组在预取未返回时也不能继续换组', async ({ page }) => {
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage
    let held = 0
    Worker.prototype.postMessage = function (message) {
      if (message.type !== 'recommend' || !message.exclude.includes('sunlight')) return post.call(this, message)
      // Hold both prefetch replies; the later on-demand load resolves to an empty group.
      if (++held <= 2) return
      this.dispatchEvent(new MessageEvent('message', { data: { id: message.id, recs: [] } }))
    }
  })
  await clickSectionBlank(page, '场景')
  await recNames(page)
  const next = recs(page).getByTestId('section-recs-next')
  await next.click()
  await expect(recs(page)).toHaveAttribute('data-round', '1')
  await expect(recs(page).locator('.recs-list[data-swapping]')).toHaveCount(0)
  await expect(recs(page).getByTestId('rec-chip')).toHaveCount(0)
  await expect(next).toBeDisabled()
  await next.dispatchEvent('click')
  await expect(recs(page)).toHaveAttribute('data-round', '1')
})

const breakRecWorker = (page: Page) =>
  page.evaluate(() => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message) {
      if (message.type === 'recommend' && !message.opts.fresh) throw new Error('Recommendation unavailable')
      return post.call(this, message)
    }
  })

test('首个常规推荐请求失败时显示空态', async ({ page }) => {
  await breakRecWorker(page)
  // Also break the main-thread fallback: its engine needs the search data. A bad body (not an abort) keeps the console clean.
  let fallbackLoads = 0
  await page.route(/\/search\.json\.gz$/, (route) => {
    fallbackLoads++
    return route.fulfill({ body: 'broken' })
  })
  await clickSectionBlank(page, '场景')
  await expect(recs(page).locator('.section-recs-empty')).toBeVisible()
  expect(fallbackLoads).toBeGreaterThan(0)
})

test('只有推荐 Worker 失败时，主线程照样给出推荐', async ({ page }) => {
  await breakRecWorker(page)
  await clickSectionBlank(page, '场景')
  await expect(recs(page).getByTestId('rec-chip').first()).toBeVisible()
})

test('换一组：标题行右边的 ⟳ 换成和上一组不重复的一组，不改文档；换焦点回到第一组', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  await recNames(page)
  const doc = await sectionChipTexts(page, '场景')
  const first = await recNames(page)
  const next = recs(page).getByTestId('section-recs-next')
  await expect(next).not.toHaveAttribute('aria-disabled', 'true')
  await next.click()
  await expect(recs(page)).toHaveAttribute('data-round', '1')
  await expect(recs(page).locator('.recs-list[data-swapping]')).toHaveCount(0)
  const second = await recNames(page)
  expect(second.length).toBeGreaterThan(0)
  expect(second.filter((n) => first.includes(n))).toEqual([])
  expect(await sectionChipTexts(page, '场景')).toEqual(doc)
  await chip(section(page, '场景'), 'cherry blossoms').click()
  await expect(recs(page)).toHaveAttribute('data-mode', 'tag')
  await expect(recs(page)).toHaveAttribute('data-round', '0')
})

test('点 + tag 输入：区块变成活动区块，推荐展开；输入添加后推荐刷新', async ({ page }) => {
  const input = section(page, '场景').getByTestId('tag-input')
  await input.click()
  await expect(recs(page)).toHaveCount(1)
  expect(await recNames(page)).toContain('sunlight')
  await input.fill('sunlight')
  await input.press('Enter')
  await expect.poll(() => sectionChipTexts(page, '场景')).toContain('sunlight')
  await expect(recs(page).getByTestId('rec-chip').filter({ has: page.locator('.chip-text').getByText('sunlight', { exact: true }) })).toHaveCount(0)
})

test('推荐展开时拖区块排序照常：推荐是卡片的一部分，跟着卡片走，不进导出', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  await recNames(page)
  const h = (await section(page, '场景').getByTestId('section-handle').boundingBox())!
  const target = (await section(page, '质量').boundingBox())!
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2)
  await page.mouse.down()
  await page.mouse.move(h.x + h.width / 2, h.y + 20, { steps: 4 })
  await expect(recs(page)).toBeVisible()
  await page.mouse.move(h.x + h.width / 2, target.y + target.height - 4, { steps: 16 })
  await page.waitForTimeout(120)
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '画师', '质量', '场景'])
  await expectRecsInside(page, '场景')
  await expect(exportBase(page)).not.toContainText('补充推荐')
})

test('负面 / 角色框的推荐：负面只推 UC 词，角色框不推别的角色', async ({ page }) => {
  await clickSectionBlank(page, '通用负面')
  const uc = await recNames(page)
  expect(uc.length).toBeGreaterThan(0)
  for (const bad of ['masterpiece', 'best quality', 'depth of field', 'outdoors']) expect(uc).not.toContain(bad)
  await page.keyboard.press('Escape')
  const frieren = page.getByTestId('character').first()
  const look = frieren.getByTestId('section').first()
  await look.scrollIntoViewIfNeeded()
  const b = (await look.boundingBox())!
  await page.mouse.click(b.x + b.width * 0.6, b.y + 14)
  const names = await recNames(page)
  expect(names).not.toContain('fern (sousou no frieren)')
  expect(names).not.toContain('emilia (re:zero)')
})

const secInspector = (page: Page) => page.getByTestId('section-inspector')

test('chip 颜色跟区块走：换区块颜色 chip 跟着变；未识别的 tag 保持灰色；12 色可选', async ({ page }) => {
  const sec = section(page, '场景')
  const hue = (loc: Locator) => loc.evaluate((e) => getComputedStyle(e).getPropertyValue('--h').trim())
  const petals = chip(sec, 'petals')
  expect(await hue(petals)).toBe(String((await sec.evaluate((e) => getComputedStyle(e).getPropertyValue('--sh'))).trim()))
  expect(await hue(chip(page, 'mika pikazo'))).not.toBe(await hue(petals))

  await clickSectionBlank(page, '场景')
  await expect(secInspector(page).getByTestId('section-color')).toHaveCount(12)
  await secInspector(page).getByRole('radio', { name: '品红' }).click()
  await expect.poll(() => hue(petals)).toBe('322')

  await petals.locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('粉色眼睛睁开')
  await page.keyboard.press('Enter')
  const unknown = chip(sec, '粉色眼睛睁开')
  await expect(unknown).toHaveAttribute('data-cat', 'text')
  expect(await hue(unknown)).not.toBe('322')
  await sec.screenshot({ path: `${SHOTS}/chip-follow-section.png` })
})

test('区块 Inspector：改名 / 颜色 / 存为模板 / 停用 / 删除后撤销；「移到」只在卡片 ⋯ 菜单里', async ({ page }) => {
  await clickSectionBlank(page, '主体')
  const name = secInspector(page).getByTestId('section-inspector-name')
  await expect(name).toHaveValue('主体')
  await expect(secInspector(page).getByTestId('section-inspector-meta')).toContainText('正面 Prompt')
  await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/section-inspector.png` })

  await name.fill('春日场景')
  await name.press('Enter')
  await expect(section(page, '春日场景')).toHaveCount(1)
  await expect(section(page, '春日场景')).toHaveAttribute('data-selected', '')

  await secInspector(page).getByRole('radio', { name: '紫' }).click()
  await expect(secInspector(page).getByRole('radio', { name: '紫' })).toHaveAttribute('aria-checked', 'true')
  await expect(section(page, '春日场景')).toHaveAttribute('style', /--sh: 295/)

  await secInspector(page).getByTestId('section-inspector-save').click()
  await page.keyboard.press('Escape')
  await expect(templateRow(page, '春日场景')).toHaveCount(1)

  await clickSectionBlank(page, '春日场景')
  await secInspector(page).getByTestId('section-inspector-mute').click()
  await expect(section(page, '春日场景')).toHaveAttribute('data-muted', '')
  await expect(secInspector(page).getByTestId('section-inspector-mute')).toHaveText(/启用/)
  await secInspector(page).getByTestId('section-inspector-mute').click()

  await expect(secInspector(page).getByTestId('section-inspector-move')).toHaveCount(0)
  await section(page, '春日场景').getByTestId('section-more').click()
  await page.getByRole('menuitem', { name: '移至' }).click()
  await page.getByRole('menuitem', { name: '负面 UC' }).click()
  expect(await sectionNames(page, 'base.uc')).toContain('春日场景')
  await expect(secInspector(page).getByTestId('section-inspector-meta')).toContainText('负面 UC')

  await secInspector(page).getByTestId('section-inspector-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(section(page, '春日场景')).toHaveCount(0)
  await expect(page.getByTestId('template-library')).toBeVisible()
  await page.locator('[data-sonner-toast]').getByRole('button', { name: '撤销' }).click()
  await expect(section(page, '春日场景')).toHaveCount(1)
})

test('区块 Inspector 的相关区块模板：按区块的 tag 推荐，单击展开详情，[插入] 插到它后面，选中不变', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  const rel = secInspector(page).getByTestId('related-templates')
  const names = await rel.getByTestId('template-name').allTextContents()
  expect(names.slice(0, 3)).toEqual(expect.arrayContaining(['和风场景', '柔和逆光']))
  for (const bad of ['通用负面', '温柔微笑', '坏笑']) expect(names).not.toContain(bad)
  const note = await rel.getByTestId('template-row').filter({ hasText: '和风场景' }).innerText()
  expect(note).toContain('shrine')
  expect(note).not.toContain('cherry blossoms')

  const relRow = rel.getByTestId('template-row').filter({ hasText: '和风场景' })
  await relRow.click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
  await expect(templateItem(page, relRow).getByTestId('template-details')).toBeVisible()
  await templateItem(page, relRow).getByTestId('template-insert').click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '和风场景', '画师', '质量'])
  await expect(section(page, '场景')).toHaveAttribute('data-selected', '')
  await expect(section(page, '和风场景')).toHaveAttribute('data-flash', '')
  await expect(secInspector(page)).toBeVisible()

  await clickSectionBlank(page, '质量')
  const q = await secInspector(page).getByTestId('related-templates').getByTestId('template-name').allTextContents()
  expect(q).toEqual(['高质量'])
})

test('没选中时助手栏只有模板库：没有单独的「助手」行，栏头不能折叠，栏头里能收起整栏', async ({ page }) => {
  const header = page.getByTestId('template-header')
  await expect(header).toContainText('模板库')
  await expect(header.locator('[aria-expanded]')).toHaveCount(0)
  await expect(page.getByTestId('assistant').getByText('助手', { exact: true })).toHaveCount(0)
  const a = (await page.getByTestId('assistant').boundingBox())!
  expect((await header.boundingBox())!.y).toBeLessThanOrEqual(a.y + 1)
  await clickSectionBlank(page, '场景')
  await expect(page.getByTestId('section-inspector').locator('header')).toContainText('选中的区块')
  await chip(page, 'smile').click()
  await expect(page.getByTestId('inspector-panel').locator('header')).toContainText('选中的 tag')
  await page.getByTestId('inspector-panel').getByTestId('assist-collapse').click()
  await expect(page.getByTestId('assist-rail')).toBeVisible()
})

test('区块模板：单击展开详情（同时只一个）· [插入]（没有选中 → 正面末尾，选中不变、新区块闪一下）/ 拖到两个区块之间 / Ctrl+K 搜索', async ({ page }) => {
  const fav = templateRow(page, '柔和逆光')
  await fav.click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
  const details = templateItem(page, fav).getByTestId('template-details')
  await expect(details).toBeVisible()
  await expect(details.getByTestId('template-chip')).toHaveCount(5)
  await expect(details).toContainText('光照 · 5 个 tag')
  const smile = templateRow(page, '温柔微笑')
  await smile.click()
  await expect(templateItem(page, smile).getByTestId('template-details')).toBeVisible()
  await expect(details).toHaveCount(0)
  await expect(page.getByTestId('template-details')).toHaveCount(1)
  await smile.click()
  await expect(page.getByTestId('template-details')).toHaveCount(0)

  await insertTemplate(page, fav)
  await expect(templateItem(page, fav).getByTestId('template-details')).toBeVisible()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量', '柔和逆光'])
  await expect(section(page, '柔和逆光')).toHaveAttribute('data-flash', '')
  await expect(page.getByTestId('template-library')).toBeVisible()
  await expect(page.locator('[data-testid=section][data-focused]')).toHaveCount(0)
  await page.getByRole('button', { name: '撤销' }).click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量'])
  await templateItem(page, fav).getByTestId('template-insert').click()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '画师', '质量', '柔和逆光'])
  await page.waitForTimeout(500)

  await folder(page, '场景').click()
  const row = templateRow(page, '和风场景')
  await row.scrollIntoViewIfNeeded()
  await drag(page, row, section(page, '画师'), { dy: -12 })
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '和风场景', '画师', '质量', '柔和逆光'])

  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByTestId('template-filter')).toBeFocused()
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await chip(page, 'smile').click()
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('template-palette-input').fill('通用')
  await page.keyboard.press('Enter')
  await expect(section(page, '通用负面').first()).toBeVisible()
})

test('区块模板栏只有一个搜索框（栏头没有搜索按钮）', async ({ page }) => {
  await expect(page.getByTestId('template-search')).toHaveCount(0)
  await expect(page.getByTestId('template-filter')).toHaveCount(1)
  await expect(page.getByTestId('template-body')).toContainText('Ctrl K')
})

test('拖模板中显示横向插入线', async ({ page }) => {
  await folder(page, '场景').click()
  const row = templateRow(page, '和风场景')
  const a = (await row.boundingBox())!
  const b = (await section(page, '画师').boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + 10)
  await page.mouse.down()
  await page.mouse.move(a.x - 40, a.y + 20, { steps: 6 })
  await page.waitForFunction(() => document.documentElement.dataset.dnd === 'template', null, { timeout: 2000 })
  await page.mouse.move(b.x + 200, b.y + 8, { steps: 14 })
  await page.waitForTimeout(150)
  await expect(section(page, '画师')).toHaveAttribute('data-insert', 'before')
  if (!process.env.E2E_NO_SCREENSHOTS) await page.screenshot({ path: `${SHOTS}/template-drag.png` })
  await page.keyboard.press('Escape')
  await page.mouse.up()
})

test('拖区块模板到两个区块之间的缝，松手后插在该处', async ({ page }) => {
  await folder(page, '场景').click()
  const upper = section(page, '场景')
  const lower = section(page, '画师')
  const a = (await upper.boundingBox())!
  const b = (await lower.boundingBox())!
  const gap = b.y - (a.y + a.height)
  expect(gap).toBeGreaterThan(0)
  await drag(page, templateRow(page, '和风场景'), lower, { dy: -(b.height + gap) / 2 })
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '和风场景', '画师', '质量'])
})

const favRows = (page: Page) => page.getByTestId('tpl-fav').locator('[data-testid=template-row][data-in-favorites]')
const favNames = (page: Page) => favRows(page).getByTestId('template-name').allTextContents()
const favFolders = (page: Page) => page.getByTestId('tpl-fav').locator('[data-testid=folder-row][data-scope=fav]')
const favFolderRow = (page: Page, path: string) => page.getByTestId('tpl-fav').locator(`[data-testid=folder-row][data-path="${path}"]`)
const treeFolderRow = (page: Page, path: string) => page.getByTestId('tpl-tree').locator(`[data-testid=folder-row][data-path="${path}"]`)
const favRootPaths = (page: Page) =>
  page.getByTestId('tpl-fav').locator('[data-testid=folder-row][data-scope=fav]').evaluateAll((els) => els.filter((e) => e.getAttribute('style')?.includes('padding-left: 4px')).map((e) => e.getAttribute('data-path')))
const treeRow = (page: Page, name: string) =>
  page.getByTestId('tpl-tree').getByTestId('template-row').filter({ has: page.getByTestId('template-name').getByText(name, { exact: true }) })
const storedLibrary = (page: Page) => page.evaluate(async () => JSON.parse((await window.__peImport('/src/store/storage.ts')).safeStorage.getItem('pe:library') ?? '{}').state)

test('模板库：多层目录；示例收藏 = 一个文件夹 + 两个模板', async ({ page }) => {
  expect(await favRootPaths(page)).toEqual(['光照'])
  expect(await favNames(page)).toEqual(['柔和逆光', '通用负面'])
  await expect(treeRow(page, '温柔微笑')).toBeVisible()
  await expect(treeFolderRow(page, '光照')).toHaveAttribute('data-fav', '')
  await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/library.png` })
})

test('收藏文件夹和模板：各自独立，同步到目录，不复制数据，刷新后恢复', async ({ page }) => {
  await treeRow(page, '温柔微笑').getByTestId('template-star').click()
  await treeRow(page, '温柔微笑').getByTestId('template-star').click()
  const before = await storedLibrary(page)
  const sectionsBefore = await sectionNames(page, 'base.prompt')

  await treeFolderRow(page, '表情').getByTestId('folder-star').click()
  expect(await favRootPaths(page)).toEqual(['光照', '表情'])
  await expect(treeFolderRow(page, '表情')).toHaveAttribute('data-fav', '')
  await favFolderRow(page, '表情').getByTestId('template-folder').click()
  await expect(favFolderRow(page, '表情/笑')).toBeVisible()
  await expect(favFolderRow(page, '表情/哭')).toBeVisible()
  await favFolderRow(page, '表情/笑').getByTestId('template-folder').click()
  const inFavFolder = page.getByTestId('tpl-fav').locator('[data-testid=template-row]:not([data-in-favorites])')
  await expect(inFavFolder.filter({ hasText: '温柔微笑' })).toBeVisible()
  await expect(inFavFolder.filter({ hasText: '温柔微笑' })).not.toHaveAttribute('data-fav', '')
  expect(await sectionNames(page, 'base.prompt')).toEqual(sectionsBefore)
  await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/library-fav-folder.png` })

  await treeRow(page, '坏笑').getByTestId('template-star').click()
  expect(await favNames(page)).toEqual(['柔和逆光', '通用负面', '坏笑'])
  await expect(inFavFolder.filter({ hasText: '坏笑' })).toHaveAttribute('data-fav', '')

  await page.reload()
  await page.waitForLoadState('networkidle')
  expect(await favRootPaths(page)).toEqual(['光照', '表情'])
  expect(await favNames(page)).toEqual(['柔和逆光', '通用负面', '坏笑'])

  await favFolderRow(page, '表情').first().getByTestId('folder-star').first().click()
  expect(await favRootPaths(page)).toEqual(['光照'])
  expect(await favNames(page)).toEqual(['柔和逆光', '通用负面', '坏笑'])
  await expect(treeFolderRow(page, '表情')).toBeVisible()
  await expect(treeFolderRow(page, '表情')).not.toHaveAttribute('data-fav', '')
  await favRows(page).filter({ hasText: '坏笑' }).click({ button: 'right' })
  await page.getByTestId('template-menu-fav').click()
  expect(await favNames(page)).toEqual(['柔和逆光', '通用负面'])
  expect(await favRootPaths(page)).toEqual(['光照'])
  await expect(treeRow(page, '坏笑')).toHaveCount(1)
  await treeFolderRow(page, '构图').click({ button: 'right' })
  await page.getByTestId('folder-menu-fav').click()
  expect(await favRootPaths(page)).toEqual(['光照', '构图'])

  const after = await storedLibrary(page)
  expect(after.sectionTemplates).toEqual(before.sectionTemplates)
  const byId = new Map(after.sectionTemplates.map((t: { id: string; name: string }) => [t.id, t.name]))
  expect(after.favorites.map((k: string) => (k.startsWith('template:') ? byId.get(k.slice(9)) : k))).toEqual(['folder:光照', '柔和逆光', '通用负面', 'folder:构图'])
})

test('模板库：收藏区和目录独立折叠；目录展开状态刷新后保持', async ({ page }) => {
  await page.getByTestId('tpl-fav-toggle').click()
  await expect(page.getByTestId('tpl-fav')).toHaveAttribute('data-collapsed', '')
  await expect(favRows(page)).toHaveCount(0)
  await expect(favFolders(page)).toHaveCount(0)
  await expect(treeRow(page, '温柔微笑')).toBeVisible()
  await folder(page, '光照').click()
  await folder(page, '表情/笑').click()
  await expect(treeRow(page, '温柔微笑')).toHaveCount(0)
  await expect(treeRow(page, '霓虹夜')).toBeVisible()
  await page.getByTestId('tpl-tree-toggle').click()
  await expect(page.getByTestId('tpl-tree').getByTestId('template-folder')).toHaveCount(0)

  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('tpl-fav')).toHaveAttribute('data-collapsed', '')
  await page.getByTestId('tpl-tree-toggle').click()
  await expect(treeRow(page, '霓虹夜')).toBeVisible()
  await expect(treeRow(page, '温柔微笑')).toHaveCount(0)
})

test('模板库：搜索过滤（名字 / tag / 中文），自动展开命中的目录', async ({ page }) => {
  const filter = page.getByTestId('template-filter')
  await filter.fill('霓虹')
  await expect(page.getByTestId('tpl-tree').getByTestId('template-row')).toHaveCount(1)
  await expect(treeRow(page, '霓虹夜')).toBeVisible()
  await filter.fill('tears')
  await expect(treeRow(page, '啜泣')).toBeVisible()
  await filter.fill('樱花')
  await expect(treeRow(page, '和风场景')).toBeVisible()
  await filter.fill('没有这个')
  await expect(page.getByTestId('template-library')).toContainText('未找到匹配')
  await filter.press('Escape')
  await expect(filter).toHaveValue('')
  await expect(treeRow(page, '和风场景')).toHaveCount(0)
})

test('删除区块模板：悬停不出删除；⋯ 和右键里删，先确认，toast 撤销放回原位置和收藏', async ({ page }) => {
  const tree = page.getByTestId('tpl-tree')
  const order = () => tree.getByTestId('template-name').allTextContents()
  const before = await order()
  const row = templateRow(page, '坏笑')
  await row.hover()
  await expect(row.getByRole('button', { name: /删除/ })).toHaveCount(0)
  await row.click()
  await templateItem(page, row).getByTestId('template-more').click()
  await page.getByTestId('template-delete').click()
  await page.getByTestId('confirm-cancel').click()
  await expect(row).toHaveCount(1)
  await templateItem(page, row).getByTestId('template-more').click()
  await page.getByTestId('template-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: '撤销' }).click()
  expect(await order()).toEqual(before)
  const favNamesBefore = await page.getByTestId('tpl-fav').locator('[data-testid=template-row][data-in-favorites]').getByTestId('template-name').allTextContents()
  await templateRow(page, '柔和逆光').first().click({ button: 'right' })
  await page.getByTestId('template-menu-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(templateRow(page, '柔和逆光')).toHaveCount(0)
  await page.getByRole('button', { name: '撤销' }).last().click()
  expect(await page.getByTestId('tpl-fav').locator('[data-testid=template-row][data-in-favorites]').getByTestId('template-name').allTextContents()).toEqual(favNamesBefore)
})

test('从收藏区拖模板进编辑区：收藏的模板、收藏的文件夹里的模板，都插成独立区块', async ({ page }) => {
  const row = favRows(page).filter({ hasText: '通用负面' })
  await page.waitForTimeout(300)
  const artistChips = await sectionChipTexts(page, '画师')
  await drag(page, row, section(page, '画师'), { dy: -12 })
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '通用负面', '画师', '质量'])
  expect(await sectionChipTexts(page, '画师')).toEqual(artistChips)
  await favFolderRow(page, '光照').getByTestId('template-folder').click()
  const inFolder = page.getByTestId('tpl-fav').locator('[data-testid=template-row]:not([data-in-favorites])').filter({ hasText: '霓虹夜' })
  await drag(page, inFolder, section(page, '质量'), { dy: 12 })
  expect(await sectionNames(page, 'base.prompt')).toEqual(['主体', '场景', '通用负面', '画师', '质量', '霓虹夜'])
  await insertTemplate(page, favRows(page).filter({ hasText: '柔和逆光' }))
  expect(await sectionNames(page, 'base.prompt')).toContain('柔和逆光')
})

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const source = (page: Page) => secInspector(page).getByTestId('section-source').last()
const sources = (page: Page) => secInspector(page).getByTestId('section-source')
const overwriteBtn = (page: Page) => secInspector(page).getByTestId('section-overwrite')
async function nudge(page: Page, sec: Locator, text: string, dy: number) {
  await chip(sec, text).click()
  await page.mouse.wheel(0, dy)
  await page.keyboard.press('Escape')
}
const toastUndo = (page: Page) => page.locator('[data-sonner-toast][data-front="true"]').getByRole('button', { name: '撤销' })
async function openEdit(page: Page, row: Locator) {
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click()
  await templateItem(page, row).getByTestId('template-more').click()
  await page.getByTestId('template-more-edit').click()
  await expect(page.getByTestId('template-edit')).toBeVisible()
}
type Tpl = { name: string; note?: string; imageKey?: string; chips: { text: string; weight: number }[] }
const storedTemplates = async (page: Page) => ((await storedLibrary(page))?.sectionTemplates ?? []) as Tpl[]
const storedTemplate = async (page: Page, name: string) => (await storedTemplates(page)).find((t) => t.name === name)

test('从模板插入 = 来自模板；改过 tag 换成「存为新模板 / 覆盖」，改回一样也不回来，Ctrl+Z 撤回去才回来；覆盖（toast 撤销）', async ({ page }) => {
  await folder(page, '构图').click()
  await insertTemplate(page, templateRow(page, '特写'))
  await clickSectionBlank(page, '特写')
  await expect(source(page)).toBeVisible()
  await expect(source(page)).toContainText('来自模板 特写')
  await expect(secInspector(page).getByTestId('section-inspector-save')).toHaveText('保存为区块模板')
  await expect(overwriteBtn(page)).toHaveCount(0)
  const sec = section(page, '特写')
  const weight = chip(sec, 'close-up').getByTestId('chip-weight')
  await nudge(page, sec, 'close-up', -100)
  await expect(weight).toHaveText('1.05')
  await expect(sources(page)).toHaveCount(0)
  await expect(secInspector(page).getByTestId('section-inspector-save')).toHaveText('保存为新模板')
  await expect(overwriteBtn(page)).toHaveText('覆盖原模板')
  await overwriteBtn(page).hover()
  await expect(page.getByRole('tooltip')).toHaveText('用此区块覆盖模板「特写」')
  await page.mouse.move(2, 890)
  await expect(secInspector(page).getByTestId('section-edited-hint')).toHaveText('从模板「特写」插入后已修改')
  await page.waitForTimeout(1000)
  await nudge(page, sec, 'close-up', 100)
  await expect(chip(sec, 'close-up').getByTestId('chip-weight')).toHaveCount(0)
  await expect(overwriteBtn(page)).toBeVisible()
  await expect(sources(page)).toHaveCount(0)
  await page.locator('body').press(`${mod}+z`)
  await page.locator('body').press(`${mod}+z`)
  await expect(source(page)).toBeVisible()
  await expect(overwriteBtn(page)).toHaveCount(0)
  await nudge(page, sec, 'close-up', -100)
  await overwriteBtn(page).click()
  const confirm = page.getByTestId('section-overwrite-confirm')
  await expect(confirm).toBeVisible()
  await expect(confirm.getByTestId('section-overwrite-keep-image')).toHaveCount(0)
  const beforeCancel = await storedTemplates(page)
  await confirm.getByRole('button', { name: '取消', exact: true }).click()
  await expect(confirm).toBeHidden()
  expect(await storedTemplates(page)).toEqual(beforeCancel)
  await overwriteBtn(page).click()
  await expect(confirm).toBeVisible()
  await confirm.getByTestId('section-overwrite-run').click()
  await expect(source(page)).toBeVisible()
  const tplWeight = async () => (await storedTemplate(page, '特写'))?.chips.find((c) => c.text === 'close-up')?.weight
  await expect.poll(tplWeight).toBeCloseTo(1.05)
  await toastUndo(page).click()
  await expect.poll(tplWeight).toBe(1)
  await expect(overwriteBtn(page)).toBeVisible()
  await clickSectionBlank(page, '主体')
  await expect(secInspector(page).getByTestId('section-inspector-name')).toHaveValue('主体')
  await expect(sources(page)).toHaveCount(0)
  await expect(overwriteBtn(page)).toHaveCount(0)
})

test('覆盖有图的模板先问要不要沿用原来的配图；存为新模板 = 关联到新模板', async ({ page }) => {
  const key = 'ex:backlight'
  await insertTemplate(page, favRows(page).filter({ hasText: '柔和逆光' }))
  await clickSectionBlank(page, '柔和逆光')
  await expect(source(page).getByTestId('template-image')).toBeVisible()
  const sec = section(page, '柔和逆光')
  await nudge(page, sec, 'light rays', -100)
  await overwriteBtn(page).click()
  const box = page.getByTestId('section-overwrite-confirm')
  await expect(box).toBeVisible()
  await expect(box.getByTestId('section-overwrite-keep-image')).toHaveAttribute('data-state', 'checked')
  await box.getByTestId('section-overwrite-keep-image').click()
  await box.getByTestId('section-overwrite-run').click()
  await expect(source(page)).toBeVisible()
  await expect.poll(async () => (await storedTemplate(page, '柔和逆光'))?.imageKey).toBeUndefined()
  await expect(source(page).getByTestId('template-image')).toHaveCount(0)
  await toastUndo(page).click()
  await expect.poll(async () => (await storedTemplate(page, '柔和逆光'))?.imageKey).toBe(key)
  await overwriteBtn(page).click()
  await page.getByTestId('section-overwrite-run').click()
  await expect(source(page).getByTestId('template-image')).toBeVisible()
  expect((await storedTemplate(page, '柔和逆光'))?.imageKey).toBe(key)
  await nudge(page, sec, 'light rays', -100)
  await secInspector(page).getByTestId('section-inspector-save').click()
  await expect(source(page)).toBeVisible()
  await expect(source(page).getByTestId('template-image')).toHaveCount(0)
  // Names stay unique: the new template is saved as 柔和逆光 2.
  await expect.poll(async () => (await storedTemplates(page)).map((t) => t.name).filter((n) => n.startsWith('柔和逆光')).sort()).toEqual(['柔和逆光', '柔和逆光 2'])
})

test('区块备注直接编辑（失焦保存、Esc 放弃）；存为模板带过去并关联；从模板插入时备注复制进来', async ({ page }) => {
  await clickSectionBlank(page, '主体')
  const note = secInspector(page).getByTestId('section-note')
  await expect(note).toHaveAttribute('placeholder', '添加备注…')
  await note.click()
  await note.fill('樱花那组别超过 1.3')
  await note.press('Escape')
  await expect(note).toHaveValue('')
  await note.click()
  await note.fill('樱花那组别超过 1.3')
  await secInspector(page).getByTestId('section-inspector-name').click()
  await expect(note).toHaveValue('樱花那组别超过 1.3')
  expect(await ownText(page)).not.toContain('樱花那组')
  await secInspector(page).getByTestId('section-inspector-save').click()
  await expect(source(page)).toBeVisible()
  expect((await storedTemplate(page, '主体'))?.note).toBe('樱花那组别超过 1.3')
  await page.locator('body').press(`${mod}+z`)
  await expect(sources(page)).toHaveCount(0)
  expect(await storedTemplate(page, '主体')).toBeTruthy()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await insertTemplate(page, treeRow(page, '主体'))
  const subjects = page.getByTestId('section').filter({ has: page.getByTestId('section-name').getByText('主体', { exact: true }) })
  await expect(subjects).toHaveCount(2)
  const second = subjects.nth(1)
  await second.scrollIntoViewIfNeeded()
  const b = (await second.boundingBox())!
  await page.mouse.click(b.x + b.width * 0.6, b.y + 14)
  await expect(note).toHaveValue('樱花那组别超过 1.3')
  await expect(source(page)).toBeVisible()
})

test('新建区块模板后编辑：遮罩保留草稿，Esc 和关闭按钮先确认', async ({ page }) => {
  await section(page, '主体').getByTestId('section-more').click()
  await page.getByTestId('save-template').click()
  await page.locator('[data-sonner-toast]').getByRole('button', { name: '编辑' }).click()
  const dialog = page.getByTestId('template-edit')
  const note = dialog.getByTestId('template-edit-note')
  await note.fill('保留这条备注')
  await page.locator('[data-slot=dialog-overlay]').click({ position: { x: 8, y: 8 } })
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await expect(note).toHaveValue('保留这条备注')
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-cancel').click()
  await expect(note).toHaveValue('保留这条备注')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.getByTestId('confirm-ok').click()
  await expect(dialog).toHaveCount(0)
  expect((await storedTemplate(page, '主体'))?.note).toBe('保留这条备注')
  await openEdit(page, treeRow(page, '主体'))
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
})

test('模板编辑弹窗——改名 / 换目录 / 备注 / 加图，保存后 toast 撤销；取消不改；图存在本机，刷新还在', async ({ page }) => {
  const row = favRows(page).filter({ hasText: '柔和逆光' })
  await openEdit(page, row)
  await expect(page.getByTestId('template-edit-name')).toBeFocused()
  await page.getByTestId('template-edit-name').fill('随便改改')
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-discard').click()
  await expect(page.getByTestId('template-edit')).toHaveCount(0)
  await openEdit(page, row)
  await expect(page.getByTestId('template-edit-name')).toHaveValue('柔和逆光')
  await page.getByTestId('template-edit-name').fill('逆光')
  await page.getByTestId('template-edit-folder').click()
  await page.getByTestId('template-edit-folder-option').filter({ hasText: /^构图$/ }).click()
  await expect(page.getByTestId('template-edit-folder-value')).toHaveText('构图')
  await page.getByTestId('template-edit-folder').click()
  await page.getByTestId('template-edit-folder-search').fill('质量')
  await page.getByTestId('template-edit-folder-search').press('Enter')
  await expect(page.getByTestId('template-edit-folder-value')).toHaveText('质量')
  await expect(page.getByTestId('template-edit')).toBeVisible()
  await page.getByTestId('template-edit-folder').click()
  await page.getByTestId('template-edit-folder-search').fill(' 光照 / 逆光 /')
  await page.getByTestId('template-edit-folder-create').click()
  await expect(page.getByTestId('template-edit-folder-value')).toHaveText('光照/逆光')
  await page.getByTestId('template-edit-note').fill('白天户外用')
  await page.getByTestId('template-edit-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1PX, 'base64') })
  await expect(page.getByTestId('template-edit-image').locator('img')).toBeVisible()
  await page.getByTestId('template-edit-save').click()
  await expect(page.getByTestId('template-edit')).toHaveCount(0)
  const renamed = favRows(page).filter({ hasText: '逆光' })
  await expect(renamed.getByTestId('template-name')).toHaveText('逆光')
  const details = templateItem(page, renamed).getByTestId('template-details')
  await expect(details.getByTestId('template-note')).toHaveText('白天户外用')
  await expect(details).toContainText('光照/逆光 · 5 个 tag')
  await expect.poll(() => details.getByTestId('template-image').locator('img').evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBeGreaterThan(0)
  expect((await storedTemplate(page, '逆光'))?.imageKey).toMatch(/^tpl-img:/)
  expect(JSON.stringify(await storedLibrary(page))).not.toContain('data:image')
  await toastUndo(page).click()
  await expect(favRows(page).filter({ hasText: '柔和逆光' })).toHaveCount(1)
  expect((await storedTemplate(page, '柔和逆光'))?.imageKey).toBe('ex:backlight')
  await openEdit(page, favRows(page).filter({ hasText: '柔和逆光' }))
  // The old preview is already visible. Enter must save the selected file
  // even when its WebP encoding finishes after the keypress.
  await submitDuringImageEncoding(page)
  await expect(page.getByTestId('template-edit')).toHaveCount(0)
  await expect.poll(async () => (await storedTemplate(page, '柔和逆光'))?.imageKey).toMatch(/^tpl-img:/)
  await page.reload()
  await page.waitForLoadState('networkidle')
  const again = favRows(page).filter({ hasText: '柔和逆光' })
  await again.click()
  await expect.poll(() => templateItem(page, again).getByTestId('template-image').locator('img').evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBeGreaterThan(0)
  await openEdit(page, again)
  await page.getByTestId('template-edit-remove').click()
  await expect(page.getByTestId('template-edit-drop')).toBeVisible()
  await page.getByTestId('template-edit-save').click()
  await expect(templateItem(page, again).getByTestId('template-image')).toHaveCount(0)
})

test('把图拖进编辑弹窗 = 配图（不出「松开导入图片」、不导入）；Ctrl+V 粘贴图片也行；右键菜单也能打开编辑', async ({ page }) => {
  await favRows(page).filter({ hasText: '通用负面' }).click({ button: 'right' })
  await page.getByTestId('template-menu-edit').click()
  await expect(page.getByTestId('template-edit-name')).toHaveValue('通用负面')
  const dlg = page.getByTestId('template-edit')
  const dt = await page.evaluateHandle((b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const t = new DataTransfer()
    t.items.add(new File([bin], 'drop.png', { type: 'image/png' }))
    return t
  }, PNG_1PX)
  await dlg.dispatchEvent('dragenter', { dataTransfer: dt })
  await dlg.dispatchEvent('dragover', { dataTransfer: dt })
  await expect(page.getByTestId('template-edit-drop')).toHaveClass(/tpl-drop-over/)
  expect(await page.getByTestId('drop-overlay').evaluate((e) => e.hasAttribute('data-show'))).toBe(false)
  await dlg.dispatchEvent('drop', { dataTransfer: dt })
  await expect(page.getByTestId('template-edit-image').locator('img')).toBeVisible()
  await expect(page.getByText('从图片导入', { exact: true })).toHaveCount(0)
  await page.getByTestId('template-edit-remove').click()
  await page.getByTestId('template-edit-name').evaluate((el, b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const t = new DataTransfer()
    t.items.add(new File([bin], 'paste.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true }))
  }, PNG_1PX)
  await expect(page.getByTestId('template-edit-image').locator('img')).toBeVisible()
  await expect(page.getByTestId('template-edit-name')).toHaveValue('通用负面')
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-discard').click()
  await expect(page.getByTestId('template-edit')).toHaveCount(0)
  await page.locator('body').dispatchEvent('dragenter', { dataTransfer: dt })
  await expect(page.getByTestId('drop-overlay')).toHaveAttribute('data-show', '')
  await page.locator('body').dispatchEvent('dragleave', { dataTransfer: dt })
})

test('Ctrl+K 高亮项停 300ms 浮出预览卡（备注 + tag），↓ 换过去，Esc 关掉整个面板', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('template-palette-input').fill('逆光')
  const card = page.getByTestId('template-palette-preview').last()
  await expect(card).toBeVisible()
  await expect(card).toContainText('柔和逆光')
  await expect(card.getByTestId('template-chip')).toHaveCount(5)
  const dlg = (await page.locator('[data-slot=dialog-content]').boundingBox())!
  expect((await card.boundingBox())!.x).toBeGreaterThan(dlg.x + dlg.width)
  await page.keyboard.press('ArrowDown')
  await expect(card).toContainText('日落轮廓光')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)
  await expect(page.getByTestId('template-palette-preview')).toHaveCount(0)
  await clickSectionBlank(page, '场景')
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('template-palette-input').fill('逆光')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)
  await clickSectionBlank(page, '柔和逆光')
  await expect(source(page)).toBeVisible()
})

test('Ctrl+K 预览卡不是一高亮就出（停 300ms）', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  await page.evaluate(() => {
    const w = window as unknown as { __t: Record<string, number> }
    w.__t = {}
    new MutationObserver(() => {
      for (const id of ['template-palette-input', 'template-palette-preview'])
        if (!w.__t[id] && document.querySelector(`[data-testid=${id}]`)) w.__t[id] = performance.now()
    }).observe(document.body, { childList: true, subtree: true })
  })
  await page.keyboard.press(`${mod}+k`)
  await page.getByTestId('template-palette-preview').waitFor()
  const t = await page.evaluate(() => (window as unknown as { __t: Record<string, number> }).__t)
  expect(t['template-palette-preview'] - t['template-palette-input']).toBeGreaterThan(250)
})

test('示例——「场景」来自「樱花晴天」（带图和备注），「通用负面」是改过的；示例模板带备注和代码画的配图', async ({ page }) => {
  await clickSectionBlank(page, '场景')
  await expect(source(page)).toContainText('来自模板 樱花晴天 · 场景')
  await expect.poll(() => source(page).getByTestId('template-image').locator('img').evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBe(512)
  await expect(secInspector(page).getByTestId('section-note')).toHaveValue(/樱花那组权重/)
  await clickSectionBlank(page, '通用负面')
  await expect(sources(page)).toHaveCount(0)
  await expect(secInspector(page).getByTestId('section-edited-hint')).toHaveText('从模板「通用负面」插入后已修改')
  await expect(overwriteBtn(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const row = favRows(page).filter({ hasText: '柔和逆光' })
  await row.click()
  const details = templateItem(page, row).getByTestId('template-details')
  await expect(details.getByTestId('template-note')).toContainText('户外白天的逆光')
  await expect.poll(() => details.getByTestId('template-image').locator('img').evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0))).toBe(512)
})

test('老存档（库 v4）迁移——示例模板补上备注和配图、加上「樱花晴天」，自己改过的不动', async ({ page }) => {
  await page.evaluate(async () => {
    const chip = (text: string) => ({ text, type: 'tag', weight: 1, disabled: false })
    const sectionTemplates = [
      { id: 'a', name: '柔和逆光', color: 'amber', folder: '光照', chips: [chip('backlighting')], createdAt: 0 },
      { id: 'b', name: '霓虹夜', color: 'violet', folder: '光照', chips: [chip('night')], createdAt: 0, note: '我自己的备注' },
      { id: 'c', name: '和风场景', color: 'rose', folder: '场景', chips: [chip('shrine')], createdAt: 0 },
      { id: 'd', name: '我的模板', color: 'sky', folder: '', chips: [chip('smile')], createdAt: 5 },
    ]
    ;(await window.__peImport('/src/store/storage.ts')).safeStorage.setItem('pe:library', JSON.stringify({ state: { sectionTemplates, favorites: [] }, version: 4 }))
  })
  await page.reload()
  await page.waitForLoadState('networkidle')
  await page.getByTestId('tpl-tree').getByTestId('template-folder').filter({ hasText: '光照' }).click()
  await templateRow(page, '柔和逆光').getByTestId('template-star').click()
  const list = await storedTemplates(page)
  expect(list.map((t) => t.name)).toEqual(['柔和逆光', '霓虹夜', '和风场景', '樱花晴天', '我的模板', '雨天', '圆眼镜'])
  expect(list[0].note).toContain('户外白天的逆光')
  expect(list[0].imageKey).toBe('ex:backlight')
  expect(list[1].note).toBe('我自己的备注')
  expect(list[1].imageKey).toBe('ex:neon')
  expect(list[4].note).toBeUndefined()
})

test('模板被删，区块显示成无关联；撤销删除后关联回来', async ({ page }) => {
  await insertTemplate(page, favRows(page).filter({ hasText: '柔和逆光' }))
  await favRows(page).filter({ hasText: '柔和逆光' }).click({ button: 'right' })
  await page.getByTestId('template-menu-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await clickSectionBlank(page, '柔和逆光')
  await expect(secInspector(page).getByTestId('section-inspector-name')).toHaveValue('柔和逆光')
  await expect(sources(page)).toHaveCount(0)
  await toastUndo(page).click()
  await expect(source(page)).toBeVisible()
})

test('选中 tag → Inspector 立即盖住区块库；取消选中后目录 / 搜索 / 滚动位置都还在', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 640 })
  for (const p of ['光照', '构图', '质量', '场景', '表情/哭', '表情/生气']) await folder(page, p).click()
  const body = page.getByTestId('template-body').locator('[data-slot=scroll-area-viewport]')
  await body.evaluate((el) => (el.scrollTop = 90))
  const top = await body.evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(0)

  await chip(page, 'very aesthetic').click()
  await expect(page.getByTestId('inspector-panel')).toBeVisible()
  await expect(page.getByTestId('assist-library')).toBeHidden()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('inspector-panel')).toHaveCount(0)
  await expect(folder(page, '光照')).toHaveAttribute('aria-expanded', 'true')
  expect(await body.evaluate((el) => el.scrollTop)).toBe(top)

  await page.getByTestId('template-filter').fill('光')
  await chip(page, 'smile').click()
  await page.getByTestId('inspector-close').click()
  await page.getByTestId('section-inspector-close').click()
  await expect(page.getByTestId('template-filter')).toBeVisible()
  await expect(page.getByTestId('template-filter')).toHaveValue('光')
})

test('Inspector 头部：英文主标题 / 中文 / [分类][来源] 同级小 chip', async ({ page }) => {
  await chip(page, 'very aesthetic').click()
  const head = inspector(page)
  await expect(head.getByTestId('inspector-literal')).toHaveText('very aesthetic')
  await expect(head.getByTestId('inspector-zh')).toHaveText('非常美观')
  await expect(head.getByTestId('inspector-category')).toHaveText('NAI 特殊')
  await expect(head.getByTestId('inspector-source')).toHaveText('官方')
  const fs = async (id: string) => Number((await head.getByTestId(id).evaluate((e) => getComputedStyle(e).fontSize)).replace('px', ''))
  expect(await fs('inspector-literal')).toBeGreaterThan(await fs('inspector-zh'))
  expect(await fs('inspector-zh')).toBeGreaterThan(await fs('inspector-category'))
  const a = (await head.getByTestId('inspector-category').boundingBox())!
  const b = (await head.getByTestId('inspector-source').boundingBox())!
  expect(a.height).toBe(b.height)
  expect(a.y).toBe(b.y)
  expect(await fs('inspector-category')).toBe(await fs('inspector-source'))
  await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/inspector-head.png` })

  const fern = page.getByTestId('character').nth(1)
  await chip(fern, 'long hair').click()
  await inspector(page).getByTestId('variant-chip').filter({ hasText: 'long flowing hair' }).getByRole('button').first().click()
  await expect(head.getByTestId('inspector-literal')).toHaveText('long flowing hair')
  await expect(head.getByTestId('inspector-source')).toHaveText('自定义')
  await expect(head.getByTestId('inspector-category')).toHaveText('通用')
  await expect(head.getByTestId('inspector-zh')).toContainText('long hair')
})

test('权重：滑条 / 输入 / 预设 / ± / 滚轮 同步同一个值', async ({ page }) => {
  await chip(page, 'smile').click()
  const w = page.getByTestId('inspector-weight')
  const input = w.getByTestId('inspector-weight-input')
  const thumb = w.getByRole('slider')
  const pressed = () => w.getByTestId('weight-preset').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-pressed') === 'true').map((e) => e.getAttribute('aria-label')))
  await expect(input).toHaveValue('1.00')
  expect(await pressed()).toEqual(['1'])

  await input.fill('1.13')
  await input.press('Enter')
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.13')
  await expect(thumb).toHaveAttribute('aria-valuenow', '1.13')
  expect(await pressed()).toEqual([])
  await input.fill('1.2')
  await input.press('Enter')
  expect(await pressed()).toEqual(['1.2'])
  await expect(input).toHaveValue('1.20')
  await thumb.focus()
  await page.keyboard.press('ArrowRight')
  await expect(input).toHaveValue('1.25')
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.25')
  await w.getByRole('button', { name: '-1', exact: true }).click()
  await expect(input).toHaveValue('-1.00')
  await expect(thumb).toHaveAttribute('aria-valuenow', '-1')
  await expect(exportBase(page)).toContainText('-1::smile::')
  await w.getByRole('button', { name: '提高权重' }).click()
  await expect(input).toHaveValue('-0.95')
  await input.focus()
  await page.keyboard.press('Shift+ArrowUp')
  await expect(input).toHaveValue('-0.70')
  await input.blur()
  await chip(page, 'smile').hover()
  await page.mouse.wheel(0, -100)
  await expect(input).toHaveValue('-0.65')
  await input.fill('9')
  await input.press('Enter')
  await expect(input).toHaveValue('5.00')
  await expect(thumb).toHaveAttribute('aria-valuenow', '3')
})

test('Inspector 在真实侧栏宽度下：预设单行等宽、权重一行、无溢出', async ({ page }) => {
  for (const width of [296, 320]) {
    await page.evaluate(async (w) => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ assistW: w }), width)
    await chip(page, 'very aesthetic').click()
    const panel = page.getByTestId('inspector-panel')
    const presets = await panel.getByTestId('weight-preset').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))
    expect(new Set(presets.map((r) => Math.round(r.y))).size, '预设一行').toBe(1)
    expect(new Set(presets.map((r) => Math.round(r.width))).size, '预设等宽').toBe(1)
    expect(presets[0].width).toBeGreaterThanOrEqual(36)
    expect(presets[0].height).toBeGreaterThanOrEqual(26)
    const row = await Promise.all(['降低权重', '权重数值', '提高权重'].map(async (n) => (await panel.getByLabel(n, { exact: true }).boundingBox())!))
    expect(new Set(row.map((r) => Math.round(r.y + r.height / 2))).size, '− 输入 + 同一行').toBe(1)
    const slider = (await panel.getByTestId('weight-slider').boundingBox())!
    const body = (await page.getByTestId('inspector').boundingBox())!
    expect(slider.width).toBeGreaterThan(body.width - 30)
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await page.getByTestId('inspector').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/inspector-${width}.png` })
    await page.keyboard.press('Escape')
  }
  await chip(page, 'mika pikazo').click()
  await expect(inspector(page).getByTestId('inspector-category')).toHaveText('画师')
  await page.getByTestId('assistant').screenshot({ path: `${SHOTS}/inspector-artist.png` })
})

test('替换 Tag：搜索官方 / 自定义，替换后权重不变', async ({ page }) => {
  await chip(page, 'cherry blossoms').click()
  const input = inspector(page).getByTestId('replace-input')
  await input.fill('月亮')
  await expect(page.getByTestId('replace-suggest')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/replace.png` })
  const first = (await page.getByTestId('replace-suggest').getByRole('option').first().locator('.tn-en').textContent())!
  await input.press('Enter')
  await expect(chip(section(page, '场景'), first)).toHaveCount(1)
  await expect(chip(section(page, '场景'), first).getByTestId('chip-weight')).toHaveText('1.2')
  await expect(inspector(page).getByTestId('inspector-literal')).toHaveText(first)
  const fern = page.getByTestId('character').nth(1)
  await chip(fern, 'purple hair').click()
  await input.fill('flowing')
  await expect(page.getByTestId('replace-suggest')).toContainText('自定义')
  await page.getByTestId('replace-suggest').getByRole('option').filter({ hasText: 'long flowing hair' }).click()
  await expect(chip(fern, 'long flowing hair')).toHaveCount(1)
  await input.fill('artist:someone new')
  await input.press('Shift+Enter')
  await expect(inspector(page).getByTestId('inspector-literal')).toHaveText('artist:someone new')
  await input.fill('lanyan')
  await expect(page.getByTestId('replace-suggest').getByRole('option').first()).toContainText('拼音')
  await input.fill('')
  await input.fill('hongfa')
  await input.press('Enter')
  await expect(inspector(page).getByTestId('inspector-literal')).toHaveText('red hair')
})

test('布局：竖条在最左；tab 行横跨助手栏 + 编辑区 + 导出栏；两侧都能收起 / 展开（栏内按钮、窄边）', async ({ page }) => {
  const r = (await page.getByTestId('app-rail').boundingBox())!
  const a = (await page.getByTestId('assistant').boundingBox())!
  const e = (await page.getByTestId('editor-scroll').boundingBox())!
  const x = (await page.getByTestId('export-panel').boundingBox())!
  const t = (await page.getByTestId('tab-row').boundingBox())!
  expect(r.x).toBe(0)
  expect(r.x + r.width).toBeLessThanOrEqual(a.x + 1)
  expect(a.x + a.width).toBeLessThanOrEqual(e.x + 1)
  expect(e.x + e.width).toBeLessThanOrEqual(x.x + 1)
  expect(a.y).toBe(t.y + t.height)
  expect(t.y).toBe(0)
  expect(t.height).toBe(36)
  expect(t.x).toBe(r.x + r.width)
  expect(Math.abs(t.x + t.width - (x.x + x.width))).toBeLessThan(1)
  expect(e.y).toBeGreaterThanOrEqual(t.y + t.height - 1)
  expect(x.y).toBeGreaterThanOrEqual(t.y + t.height - 1)

  const w0 = e.width
  await page.getByTestId('export-collapse').click()
  await expect(page.getByTestId('export-rail')).toBeVisible()
  await page.getByTestId('assist-collapse').click()
  await expect(page.getByTestId('assist-rail')).toBeVisible()
  await expect.poll(async () => (await page.getByTestId('editor-scroll').boundingBox())!.width).toBeGreaterThan(w0 + 500)
  await page.screenshot({ path: `${SHOTS}/both-collapsed.png` })
  await page.getByTestId('export-rail').click()
  await expect(page.getByTestId('export-panel')).toBeVisible()
  await page.getByTestId('assist-rail').click()
  await expect(page.getByTestId('assistant')).toBeVisible()
})

test('栏头小控件：EN / 中文 / JSON 切换 24px 高，左右收起按钮 24px、图标 16px', async ({ page }) => {
  const list = page.getByTestId('export-panel').locator('[data-slot=tabs-list]')
  expect((await list.boundingBox())!.height).toBe(24)
  for (const id of ['assist-collapse', 'export-collapse']) {
    const b = page.getByTestId(id)
    expect((await b.boundingBox())!.width).toBe(24)
    expect((await b.locator('svg').boundingBox())!.width).toBe(16)
  }
})

test('导出：中文对照和 JSON', async ({ page }) => {
  await page.getByTestId('export-tab-zh').click()
  await expect(exportBase(page)).toContainText('1.2::樱花, 花瓣::')
  await page.getByTestId('export-tab-json').click()
  const json = JSON.parse((await page.getByTestId('export-json').textContent())!)
  expect(json.v4_prompt.caption.char_captions).toHaveLength(3)
  expect(json.v4_prompt.caption.char_captions.map((c: { char_caption: string }) => c.char_caption.split(', ')[0])).toEqual(['girl', 'girl', 'boy'])
})

test('fork 按钮在文档工具栏（保存旁边），tab 栏只有 tab / 新建 / 关闭', async ({ page }) => {
  await expect(page.getByTestId('tab-bar').getByTestId('fork-tab')).toHaveCount(0)
  const fork = page.getByTestId('fork-tab')
  const save = page.getByTestId('save-doc')
  const f = (await fork.boundingBox())!
  const sv = (await save.boundingBox())!
  expect(Math.abs(f.y - sv.y)).toBeLessThan(4)
  expect(f.x).toBeLessThan(sv.x)
  await fork.click()
  const tabs = page.getByTestId('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('data-active', '')
  await expect(tabs.nth(1).getByTestId('tab-title')).toHaveText('樱花下的师徒 ⑂')
  await tabs.nth(1).hover()
  await expect(page.getByRole('tooltip')).toHaveText('樱花下的师徒 ⑂\nfork 自「樱花下的师徒」')
})

test('Ctrl+D fork：深拷贝，各自独立的 undo 栈', async ({ page }) => {
  await chip(page, 'smile').click()
  await page.mouse.wheel(0, -100)
  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+d`)
  const tabs = page.getByTestId('tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1).getByTestId('tab-title')).toHaveText('樱花下的师徒 ⑂')
  await chip(page, 'smile').hover()
  await chip(page, 'smile').locator('.chip-x').click()
  await tabs.nth(0).click()
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveText('1.05')
  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+z`)
  await expect(chip(page, 'smile').getByTestId('chip-weight')).toHaveCount(0)
  await tabs.nth(1).click()
  await expect(chip(page, 'smile')).toHaveCount(0)
})

test('新标签页 = 开始页：新建 / 最近关闭 / 我的文档；我的文档里开着的切过去', async ({ page }) => {
  await page.getByTestId('save-doc').click()
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-page')).toBeVisible()
  await expect(page.getByTestId('tab').nth(1).getByTestId('tab-title')).toHaveText('新标签页')
  await expect(page.getByTestId('start-doc')).toHaveCount(5)
  await page.screenshot({ path: `${SHOTS}/start-page.png` })
  await page.getByTestId('start-search').fill('不存在的东西')
  await expect(page.getByTestId('start-doc')).toHaveCount(0)
  await page.getByTestId('start-search').fill('cherry')
  await expect(page.getByTestId('start-doc')).toHaveCount(2)
  await page.getByTestId('start-doc').first().getByRole('button', { name: /打开/ }).click()
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await expect(page.getByTestId('tab').nth(0)).toHaveAttribute('data-active', '')
  await expect(chip(page, 'smile')).toHaveCount(1)

  await chip(page, 'smile').hover()
  await chip(page, 'smile').locator('.chip-x').click()
  await expect(page.getByTestId('tab').nth(0)).toHaveAttribute('data-unsaved', '')
  await page.getByTestId('tab').nth(0).getByTestId('close-tab').click()
  await page.getByTestId('confirm-discard').click()
  await expect(page.getByTestId('start-recent')).toHaveCount(1)
  await expect(page.getByTestId('start-from-preset')).toHaveCount(0)
  await page.getByTestId('start-new').click()
  await expect(page.getByTestId('box-base.prompt').getByTestId('section')).toHaveCount(1)
})

test('我的文档卡片「创建副本」：在当前新标签页打开 ⑂ 副本，未保存，原文档不变', async ({ page }) => {
  // The example library already holds 樱花下的师徒, so saving the open example renames it (names stay unique).
  await page.getByTestId('save-doc').click()
  const name = '樱花下的师徒 2'
  const tabs = page.getByTestId('tab')
  const linkOf = () => page.evaluate(async () => {
    const { useTabs } = await window.__peImport('/src/store/tabs.ts')
    const s = useTabs.getState()
    return s.links[s.activeId] ?? null
  })
  const docCount = async () => (await storedLibrary(page)).docs.length
  const before = await docCount()
  await page.getByTestId('new-tab').click()
  const card = page.getByTestId('start-doc').filter({ has: page.locator(`[data-testid=start-doc-rename][aria-label="重命名 ${name}"]`) })
  await card.hover()
  await card.getByTestId('start-doc-duplicate').click()
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('data-active', '')
  await expect(tabs.nth(1).getByTestId('tab-title')).toHaveText(`${name} ⑂`)
  await expect(page.getByTestId('doc-title')).toHaveValue(`${name} ⑂`)
  await expect(chip(page, 'smile')).toHaveCount(1)
  expect(await linkOf()).toBeNull()
  await tabs.nth(1).hover()
  await expect(page.getByRole('tooltip')).toHaveText(`${name} ⑂\nfork 自「${name}」`)

  await page.getByTestId('new-tab').click()
  await card.click({ button: 'right' })
  await page.getByTestId('start-doc-menu-duplicate').click()
  await expect(tabs).toHaveCount(3)
  await expect(tabs.nth(2).getByTestId('tab-title')).toHaveText(`${name} ⑂2`)
  expect(await docCount()).toBe(before)
  await expect(tabs.nth(0).getByTestId('tab-title')).toHaveText(name)
})

test('新标签页：空搜索框 Enter 新建空白', async ({ page }) => {
  await page.getByTestId('new-tab').click()
  await page.getByTestId('start-search').press('Enter')
  await expect(page.getByTestId('box-base.prompt').getByTestId('section')).toHaveCount(1)
  await expect(sectionNames(page, 'base.prompt')).resolves.toEqual(['新区块'])
})

test('开始页：无搜索词的方向键、读屏语义与 Escape', async ({ page }) => {
  await page.getByTestId('new-tab').click()
  const search = page.getByTestId('start-search')
  await expect(search).toHaveAttribute('role', 'combobox')
  await expect(search).toHaveAttribute('aria-label', '搜索我的文档、最近关闭')
  await expect(page.locator('[data-testid=start-doc][data-active]')).toHaveCount(0)
  await search.press('ArrowDown')
  const first = page.getByTestId('start-doc').first()
  await expect(first).toHaveAttribute('data-active', '')
  await expect(first).toHaveCSS('outline-width', '2px')
  await expect(first).toHaveCSS('outline-offset', '2px')
  await expect.poll(() => first.evaluate(el => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--accent)'
    el.append(probe)
    const accent = getComputedStyle(probe).color
    probe.remove()
    return getComputedStyle(el).outlineColor === accent
  })).toBe(true)
  await expect(search).toHaveAttribute('aria-activedescendant', await first.getAttribute('id') ?? '')
  await search.press('Enter')
  await expect(page.getByTestId('doc-title')).toHaveValue('樱花下的师徒')
  await page.getByTestId('new-tab').click()
  await search.fill('girl')
  await expect(page.getByTestId('start-search-status')).toContainText('个结果')
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(search).toBeFocused()
  await expect(search).not.toHaveAttribute('aria-activedescendant')
  await search.press('Escape')
  await expect(search).not.toBeFocused()
})

test('新标签页：我的文档默认两行、展开收回、搜索全部与窄窗口', async ({ page }) => {
  await page.evaluate(async () => {
    const { useLibrary } = await window.__peImport('/src/store/library.ts')
    const source = useLibrary.getState().docs[0].doc
    useLibrary.setState({ docs: [], recent: [] })
    for (let i = 0; i < 10; i++) useLibrary.getState().saveDoc({ ...source, meta: { ...source.meta, title: `测试文档 ${i}` } })
    useLibrary.getState().pushRecent('最近关闭', source)
  })
  await page.getByTestId('new-tab').click()
  const cards = page.getByTestId('start-doc')
  const toggle = page.getByTestId('start-doc-toggle')
  await expect(cards).toHaveCount(6)
  await expect(toggle).toHaveText('展开全部 10 个')
  await toggle.click()
  await expect(cards).toHaveCount(10)
  await expect(toggle).toHaveText('收回')
  await toggle.click()
  await expect(cards).toHaveCount(6)
  await page.getByTestId('start-search').fill('测试文档')
  await expect(cards).toHaveCount(10)
  await expect(toggle).toHaveCount(0)
  await page.getByTestId('start-search').press('Escape')
  await expect(cards).toHaveCount(6)
  await page.setViewportSize({ width: 800, height: 900 })
  await expect(cards).toHaveCount(4)
  await page.getByTestId('start-search').press('ArrowDown')
  await expect(page.getByTestId('start-recent')).toHaveAttribute('data-active', '')
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(cards).toHaveCount(6)
})

test('开始页：不保存和空文档都不进最近关闭，旧副本照旧能开；搜索和侧栏一致、↵ 打开；保存 = 覆盖同一份；删除可撤销', async ({ page }) => {
  const discard = () => page.getByTestId('confirm-discard').click()
  await page.getByTestId('new-tab').click()
  await newDoc(page)
  await page.getByTestId('tab').nth(1).getByTestId('close-tab').click({ force: true })
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-doc')).toHaveCount(4)
  await expect(page.getByTestId('start-recent')).toHaveCount(0)
  await page.waitForTimeout(250)
  const exampleDoc = await page.evaluate(async () => {
    const t = await window.__peImport('/src/store/tabs.ts')
    return t.getDocStore(t.useTabs.getState().order[0]).getState().doc
  })
  await page.getByTestId('tab').nth(0).getByTestId('close-tab').click({ force: true })
  await discard()
  await expect(page.getByTestId('start-recent')).toHaveCount(0)
  // A copy that older versions kept on 不保存 (旧副本) still lists and opens.
  await page.evaluate(async (doc) => {
    const { useLibrary } = await window.__peImport('/src/store/library.ts')
    useLibrary.getState().pushRecent(doc.meta.title, doc)
  }, exampleDoc)
  await expect(page.getByTestId('start-recent')).toHaveCount(1)

  const search = page.getByTestId('start-search')
  const sakura = page.getByTestId('start-doc').filter({ hasText: '樱花下的师徒' })
  for (const q of ['frieren', '微笑', '芙莉莲', 'girl smile']) {
    await search.fill(q)
    await expect(sakura).toHaveCount(1)
  }
  await search.fill('frieren')
  await expect(page.getByTestId('start-doc')).toHaveCount(1)
  await search.fill('smile 不存在')
  await expect(page.getByTestId('start-doc')).toHaveCount(0)
  await search.fill('cherry')
  await expect(page.getByTestId('start-recent')).toHaveAttribute('data-active', '')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByTestId('start-doc')).toHaveAttribute('data-active', '')
  await page.keyboard.press('ArrowUp')
  await expect(page.getByTestId('start-recent')).toHaveAttribute('data-active', '')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('doc-title')).toHaveValue('樱花下的师徒')

  await page.keyboard.press(`${mod}+s`)
  await page.keyboard.press(`${mod}+s`)
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-recent')).toHaveCount(0)
  await expect(page.getByTestId('start-doc')).toHaveCount(5)

  const example = sakura.last()
  await example.hover()
  await example.getByTestId('start-doc-remove').click()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByTestId('start-doc')).toHaveCount(4)
  await page.locator('[data-sonner-toast]').filter({ hasText: '已删除' }).getByRole('button', { name: '撤销' }).click()
  await expect(page.getByTestId('start-doc')).toHaveCount(5)
  await expect(page.getByTestId('start-doc').nth(1)).toContainText('樱花下的师徒')
})

const storeState = (page: Page) =>
  page.evaluate(async () => {
    // Vite HMR adds ?t= to module URLs; importing the loaded URL avoids a second, uninitialized store instance.
    const live = (path: string) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => new URL(n).pathname === path) ?? path
    const [libPath, listsPath] = [live('/src/store/library.ts'), live('/src/store/lists.ts')]
    const lib = (await import(/* @vite-ignore */ libPath)).useLibrary.getState()
    const lists = (await import(/* @vite-ignore */ listsPath)).useLists.getState().lists
    const names = (l: { name?: string; title?: string }[]) => l.map((t) => t.name ?? t.title)
    return {
      sections: names(lib.sectionTemplates),
      characters: names(lib.characterTemplates),
      docs: names(lib.docs),
      variants: Object.keys(lib.variants),
      favorites: lib.favorites as string[],
      sectionIds: Object.fromEntries(lib.sectionTemplates.map((t: { name: string; id: string }) => [t.name, t.id])),
      lists: names(lists),
    }
  })

test('新文档只改步数：关闭时确认，不保存后撤销放回原步数（不进最近关闭）', async ({ page }) => {
  await page.getByTestId('new-tab').click()
  await page.getByTestId('start-new').click()
  const tab = page.getByTestId('tab').last()
  await expect(tab).not.toHaveAttribute('data-unsaved', '')
  await openParams(page)
  const steps = page.getByTestId('set-steps').locator('input')
  await page.getByTestId('set-steps-slider-dec').click()
  const changed = await steps.inputValue()
  await closeParams(page)
  await tab.getByTestId('close-tab').click()
  await expect(page.getByTestId('confirm-dialog')).toContainText('不保存将丢弃此文档')
  await page.getByTestId('confirm-discard').click()
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-recent')).toHaveCount(0)
  await page.locator('[data-sonner-toast]').filter({ hasText: '已丢弃对' }).getByRole('button', { name: '撤销' }).click()
  await openParams(page)
  await expect(steps).toHaveValue(changed)
})

test('用户（没有 pe:seed）第一次打开没有示例：空白文档、库是空的；开始页只有「新建」「从图片导入」，状态栏写键盘操作', async ({ page }) => {
  await resetStore(page, { seed: null })
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('doc-title')).toHaveValue('未命名')
  await expect(page.getByTestId('box-base.prompt').getByTestId('section')).toHaveCount(3)
  await expect(page.getByTestId('box-base.prompt').getByTestId('chip')).toHaveCount(0)
  expect(await storeState(page)).toMatchObject({ sections: [], characters: [], docs: [], variants: [], favorites: [], lists: [] })
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-new')).toBeVisible()
  await expect(page.getByTestId('start-import')).toBeVisible()
  await expect(page.getByTestId('start-from-preset')).toHaveCount(0)
  await expect(page.getByTestId('start-sample')).toHaveCount(0)
  await expect(page.getByTestId('start-doc')).toHaveCount(0)
  await expect(page.getByTestId('start-page')).toContainText('在编辑器中点击「保存」或按 Ctrl+S 后显示在此处')
  await expect(page.getByTestId('status-hint')).toHaveText('↑↓ 选择 · ↵ 打开 · 搜索框为空时 ↵ 新建空白文档')
})

test('老存档（库 v8、list v2）去掉没改过的示例；改过的、自己存的，和指向它们的收藏留着', async ({ page }) => {
  await page.evaluate(async () => {
    // Vite HMR adds ?t= to module URLs; importing the loaded URL avoids a second, uninitialized store instance.
    const live = (path: string) => performance.getEntriesByType('resource').map((e) => e.name).find((n) => new URL(n).pathname === path) ?? path
    const [libPath, listsPath] = [live('/src/store/library.ts'), live('/src/store/lists.ts')]
    const lib = (await import(/* @vite-ignore */ libPath)).useLibrary.getState()
    const lists = (await import(/* @vite-ignore */ listsPath)).useLists.getState().lists
    const state = JSON.parse(JSON.stringify({ ...lib }))
    const smile = state.sectionTemplates.find((t: { name: string }) => t.name === '温柔微笑')
    smile.note = '我改过的备注'
    state.sectionTemplates.push({ id: 'own', name: '我的模板', color: 'sky', folder: '光照', chips: [{ text: 'smile', type: 'tag', weight: 1, disabled: false }], createdAt: 5 })
    state.characterTemplates.find((t: { name: string }) => t.name === '菲伦').note = '我改过的'
    state.favorites = [...state.favorites, `template:${smile.id}`]
    const store = (await window.__peImport('/src/store/storage.ts')).safeStorage
    store.setItem('pe:library', JSON.stringify({ state, version: 8 }))
    store.setItem('pe:lists', JSON.stringify({ state: { lists, norm: 2 }, version: 2 }))
    localStorage.removeItem('pe:seed')
  })
  const before = await storeState(page)
  expect(before.favorites).toEqual(['folder:光照', `template:${before.sectionIds['柔和逆光']}`, `template:${before.sectionIds['通用负面']}`])
  await page.reload()
  await page.waitForLoadState('networkidle')
  const after = await storeState(page)
  expect(after.sections).toEqual(['温柔微笑', '我的模板'])
  expect(after.characters).toEqual(['菲伦'])
  expect(after.docs).toEqual([])
  expect(after.variants).toEqual([])
  expect(after.lists).toEqual([])
  expect(after.favorites).toEqual(['folder:光照', `template:${after.sectionIds['温柔微笑']}`])
  await expect(page.getByTestId('doc-title')).toHaveValue('樱花下的师徒')
  await expect(page.getByTestId('chip').first()).toBeVisible()
})

test('tab 栏：已有新标签页时 + 切过去；拖动排序；放不下先缩窄再横滚，+ 一直看得见', async ({ page }) => {
  const tabs = page.getByTestId('tab')
  await page.getByTestId('new-tab').click()
  await page.getByTestId('tab').nth(0).click()
  await page.getByTestId('new-tab').click()
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('data-active', '')

  await page.waitForTimeout(250)
  const a = (await tabs.nth(0).boundingBox())!
  const b = (await tabs.nth(1).boundingBox())!
  await page.mouse.move(a.x + 20, a.y + 15)
  await page.mouse.down()
  await page.mouse.move(a.x + 40, a.y + 15, { steps: 4 })
  await page.mouse.move(b.x + b.width, a.y + 15, { steps: 10 })
  await page.mouse.up()
  await expect(tabs.nth(1).getByTestId('tab-title')).toHaveText('樱花下的师徒')
  await page.waitForTimeout(100) // dnd-kit suppresses the click immediately after a drag, so wait before testing a separate click.

  for (let i = 0; i < 14; i++) {
    await page.getByTestId('new-tab').click()
    await newDoc(page)
  }
  const bar = page.getByTestId('tab-bar')
  expect(await tabs.first().evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(96)
  await expect(page.getByTestId('new-tab')).toBeInViewport()
  const before = await bar.evaluate((e) => e.scrollLeft)
  expect(before).toBeGreaterThan(0)
  await bar.hover()
  await page.mouse.wheel(0, -200)
  await expect.poll(() => bar.evaluate((e) => e.scrollLeft)).toBeLessThan(before)
})

test('tab 栏 Chrome 式：竖线在 tab 之间，悬停块和当前卡片两边的线让开、末尾无线；× 一直显示，放不下时只有当前 tab 有 ×；末尾「全部 tab」下拉列出全部、点了切过去', async ({ page }) => {
  for (const t of ['雨夜街头', '单人立绘 · 白底']) {
    await page.getByTestId('new-tab').click()
    await page.getByTestId('start-doc').filter({ hasText: t }).first().locator('button').first().click()
  }
  const tabs = page.getByTestId('tab')
  await tabs.first().click()
  await page.mouse.move(700, 600)
  const sep = (i: number) => page.locator('.tab-item').nth(i).evaluate((e) => getComputedStyle(e, '::after').opacity)
  const card = (i: number) => tabs.nth(i).evaluate((e) => getComputedStyle(e, '::before').opacity)
  const hover = (i: number) => tabs.nth(i).evaluate((e) => getComputedStyle(e, '::after').opacity)
  await expect.poll(() => sep(0)).toBe('0')
  await expect.poll(() => sep(1)).toBe('1')
  await expect.poll(() => sep(2)).toBe('0')
  await expect.poll(() => card(0)).toBe('1')
  for (const i of [1, 2]) await expect.poll(() => card(i)).toBe('0')
  for (let i = 0; i < 3; i++) await expect(tabs.nth(i).getByTestId('close-tab')).toBeVisible()
  await expect.poll(() => tabs.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))).toEqual([200, 200, 200])
  await tabs.nth(1).hover()
  for (let i = 0; i < 3; i++) await expect.poll(() => sep(i)).toBe('0')
  await expect.poll(() => hover(1)).toBe('1')
  await expect.poll(() => card(1)).toBe('0')
  await tabs.first().hover()
  await expect.poll(() => hover(0)).toBe('0')
  await expect.poll(() => sep(0)).toBe('0')
  await page.mouse.move(700, 600)

  await page.getByTestId('all-tabs').click()
  const items = page.getByTestId('all-tabs-item')
  await expect(items).toHaveCount(3)
  await expect(items).toHaveText(['樱花下的师徒', '雨夜街头', '单人立绘 · 白底'])
  await expect(items.first()).toHaveAttribute('data-state', 'checked')
  await items.nth(1).click()
  await expect(page.getByTestId('tab').nth(1)).toHaveAttribute('data-active', '')
  await expect(page.getByTestId('doc-title')).toHaveValue('雨夜街头')
  await expect.poll(() => card(0)).toBe('0')
  await expect.poll(() => card(1)).toBe('1')
  await expect.poll(() => card(2)).toBe('0')
  for (let i = 0; i < 3; i++) await expect.poll(() => sep(i)).toBe('0')

  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await tabs.nth(2).hover()
  await expect.poll(() => hover(2)).toBe('1')
  const lightness = async (i: number, pseudo: string) => tabs.nth(i).evaluate((e, pseudo) => {
    const color = getComputedStyle(e, pseudo).backgroundColor
    if (!color.startsWith('oklch(')) throw new Error('Expected an OKLCH tab surface: ' + color)
    return Number(color.match(/oklch\(([^ ]+)/)![1])
  }, pseudo)
  expect(await lightness(2, '::after')).toBeLessThan(await lightness(1, '::before'))
  await page.evaluate(() => document.documentElement.classList.remove('dark'))
  await page.mouse.move(700, 600)

  const row = page.getByTestId('tab-row')
  for (let i = 0; i < 20 && (await row.getAttribute('data-compressed')) === null; i++) {
    await page.getByTestId('new-tab').click()
    await newDoc(page)
    await page.waitForTimeout(250)
  }
  await expect(row).toHaveAttribute('data-compressed', '')
  await expect(tabs.last().getByTestId('close-tab')).toBeVisible()
  await expect(tabs.first()).toHaveAttribute('data-unsaved', '')
  await expect(tabs.first().getByTestId('close-tab')).toBeVisible()
  await tabs.nth(1).hover()
  await expect(tabs.nth(1).getByTestId('close-tab')).toBeHidden()
  await tabs.last().getByTestId('close-tab').click()
  await page.mouse.move(700, 600)
  await expect(row).not.toHaveAttribute('data-compressed')
  await expect(tabs.nth(1).getByTestId('close-tab')).toBeVisible()
})

test('全部 tab 菜单关闭全部文档，只剩新标签页时置灰', async ({ page }) => {
  await page.getByTestId('fork-tab').click()
  await page.getByTestId('new-tab').click()
  const tabs = page.getByTestId('tab')
  await expect(tabs).toHaveCount(3)
  const menu = page.getByTestId('all-tabs')
  const closeAll = page.getByTestId('all-tabs-close-all')
  await menu.click()
  await closeAll.click()
  await expect(page.getByTestId('confirm-dialog')).toHaveAccessibleName('保存对 2 份文档的更改？')
  await page.getByTestId('confirm-discard').click()
  await expect(tabs).toHaveCount(1)
  await expect(tabs.getByTestId('tab-title')).toHaveText('新标签页')
  await menu.click()
  await expect(closeAll).toBeDisabled()
})

test('tab 等宽：少量 200，增多缩窄；连续关闭保持宽度，离开和右键关闭重排', async ({ page }) => {
  const tabs = page.getByTestId('tab')
  const widths = () => tabs.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)))
  for (let i = 0; i < 2; i++) {
    await page.getByTestId('new-tab').click()
    await newDoc(page)
  }
  await expect.poll(widths).toEqual([200, 200, 200])
  for (let i = 0; i < 5; i++) {
    await page.getByTestId('new-tab').click()
    await newDoc(page)
  }
  await page.waitForTimeout(250)
  const initial = (await widths())[0]
  expect(initial).toBeLessThan(200)
  expect(initial).toBeGreaterThanOrEqual(120)
  expect(new Set(await widths()).size).toBe(1)
  const close = (await tabs.nth(1).getByTestId('close-tab').boundingBox())!
  const x = close.x + close.width / 2
  const y = close.y + close.height / 2
  await page.mouse.click(x, y)
  await expect(tabs).toHaveCount(7)
  await page.waitForTimeout(250)
  expect(await widths()).toEqual(Array(7).fill(initial))
  const next = (await tabs.nth(1).getByTestId('close-tab').boundingBox())!
  expect(next.x).toBe(close.x)
  await page.mouse.click(x, y)
  await expect(tabs).toHaveCount(6)
  expect(await widths()).toEqual(Array(6).fill(initial))
  await page.mouse.move(700, 600)
  await expect.poll(async () => (await widths())[0]).toBeGreaterThan(initial)
  await page.waitForTimeout(250)
  const middleWidth = (await widths())[0]
  await tabs.nth(1).click({ button: 'middle' })
  await expect(tabs).toHaveCount(5)
  await page.waitForTimeout(250)
  expect(await widths()).toEqual(Array(5).fill(middleWidth))
  await tabs.nth(1).click({ button: 'right' })
  await page.getByTestId('tab-menu-close').click()
  await expect(tabs).toHaveCount(4)
  await expect.poll(widths).toEqual([200, 200, 200, 200])
})

test('布局：自动右栏随窗口取 40%，手动宽度保持，双击恢复自动', async ({ page }) => {
  const width = () => page.locator('#right-panel').evaluate((el) => Math.round(el.getBoundingClientRect().width))
  for (const [viewport, expected] of [[1920, 630], [1440, 438], [1100, 360], [1920, 630]]) {
    await page.setViewportSize({ width: viewport, height: 900 })
    await expect.poll(width).toBe(expected)
  }
  const edge = (await page.getByTestId('right-resize').boundingBox())!
  await page.mouse.move(edge.x, edge.y + 200)
  await page.mouse.down()
  await page.mouse.move(edge.x + 130, edge.y + 200, { steps: 5 })
  await page.mouse.up()
  await expect.poll(width).toBe(500)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(width).toBe(500)
  await page.getByTestId('right-resize').dblclick()
  await expect.poll(width).toBe(438)
  await page.setViewportSize({ width: 1920, height: 900 })
  await expect.poll(width).toBe(630)
})

for (const viewportWidth of [1440, 1100]) {
  test(`切 tab 不闪：${viewportWidth}`, async ({ page }) => {
    await page.setViewportSize({ width: viewportWidth, height: 900 })
    await page.getByTestId('new-tab').click()
    const record = async () => page.getByTestId('tab').first().evaluate((tab) => new Promise<number[][]>((resolve) => {
      const frames: number[][] = []
      const start = performance.now()
      const tick = () => {
        const w = (selector: string) => document.querySelector(selector)?.getBoundingClientRect().width ?? 0
        frames.push([w('.editor-assistant'), w('#editor-panel'), w('#right-panel')])
        if (performance.now() - start < 600) requestAnimationFrame(tick)
        else resolve(frames)
      }
      tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
      requestAnimationFrame(tick)
    }))
    const check = (frames: number[][]) => {
      const last = frames.at(-1)!
      expect(last[2]).toBe(viewportWidth === 1440 ? 438 : 360)
      expect(last[0]).toBe(296)
      for (const frame of frames) {
        if (frame[2]) expect(Math.abs(frame[2] - last[2])).toBeLessThanOrEqual(1)
        if (frame[0]) expect(frame[0]).toBe(last[0])
      }
    }
    check(await record())
    await page.keyboard.press(`${mod}+d`)
    await expect(page.getByTestId('tab')).toHaveCount(3)
    check(await record())
  })
}

test('新标签页隐藏助手栏、tab 行不动、问 AI 置灰，回文档恢复状态', async ({ page }) => {
  const by = (id: string) => page.getByTestId(id)
  const t0 = (await page.getByTestId('tab-row').boundingBox())!
  const a0 = (await by('assistant').boundingBox())!
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-page')).toBeVisible()
  await page.waitForTimeout(250)
  const t1 = (await page.getByTestId('tab-row').boundingBox())!
  expect(t1.x).toBe(t0.x)
  await expect(by('assistant')).toHaveCount(0)
  await expect(by('assist-rail')).toHaveCount(0)
  await expect(by('assist-resize')).toHaveCount(0)
  const rail = (await by('app-rail').boundingBox())!
  const s = (await page.getByTestId('start-page').boundingBox())!
  expect(s.x).toBe(rail.x + rail.width)
  await expect(by('rail-ai')).toBeDisabled()
  await expect(by('rail-ai')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Control+l')
  await expect(by('ai-chat')).toHaveCount(0)
  await by('rail-settings').click()
  await expect(by('rail-ai')).toBeDisabled()
  await page.keyboard.press('Control+l')
  await expect(page).toHaveURL(/settings/)
  await by('page-gallery').click()
  await page.keyboard.press('Control+l')
  await expect(page).toHaveURL(/gallery/)
  await by('page-editor').click()
  await by('tab').first().click()
  await page.waitForTimeout(250)
  expect((await by('assistant').boundingBox())!.width).toBe(a0.width)
  expect((await by('tab-row').boundingBox())!.x).toBe(t0.x)
  await page.evaluate(async () => {
    const { usePrefs } = await (window as any).__peImport('/src/store/prefs.ts')
    usePrefs.getState().set({ assistOpen: false })
  })
  await by('new-tab').click()
  await expect(by('assist-rail')).toHaveCount(0)
  await by('tab').first().click()
  await expect(by('assist-rail')).toBeVisible()
  await by('rail-ai').click()
  await expect(by('ai-chat')).toBeVisible()
  const state = () => page.evaluate(async () => {
    const { useChat } = await (window as any).__peImport('/src/store/chat.ts')
    const { usePrefs } = await (window as any).__peImport('/src/store/prefs.ts')
    const { open, openedSidebar } = useChat.getState()
    const { assistOpen, assistW } = usePrefs.getState()
    return { open, openedSidebar, assistOpen, assistW }
  })
  const before = await state()
  await by('new-tab').click()
  await page.keyboard.press('Control+l')
  expect(await state()).toEqual(before)
  await by('tab').first().click()
  await expect(by('ai-chat')).toBeVisible()
  expect(await state()).toEqual(before)
  await page.evaluate(async () => {
    const { usePrefs } = await (window as any).__peImport('/src/store/prefs.ts')
    usePrefs.getState().set({ chatEntry: 'tab' })
  })
  await expect(by('ai-chat').getByTestId('assist-tabs')).toBeVisible()
  await by('new-tab').click()
  await expect(by('assist-tabs')).toHaveCount(0)
  await page.keyboard.press('Control+l')
  expect(await state()).toEqual(before)
})

test('刷新后 tab、开始页状态都恢复', async ({ page }) => {
  await page.getByTestId('new-tab').click()
  await page.waitForTimeout(300)
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('tab')).toHaveCount(2)
  await expect(page.getByTestId('start-page')).toBeVisible()
  await page.getByTestId('tab').nth(0).click()
  await expect(chip(page, 'smile')).toHaveCount(1)
})

const artistCard = (page: Page, name: string) => page.getByTestId('artist-card').filter({ has: page.getByTestId('artist-name').getByText(name, { exact: true }) })

/** Cloudflare challenges headless browsers, so real Danbooru images and API responses are unavailable here. */
async function openArtists(page: Page, log?: string[], byPop = false) {
  await routeDanbooru(page, { log })
  if (!byPop) await page.evaluate(async () => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ artistSort: { by: 'count', desc: true } }))
  await page.getByTestId('page-artists').click()
  await artistCard(page, byPop ? 'bluefield' : 'dairi').waitFor()
}
const findArtist = async (page: Page, name: string) => {
  await page.getByTestId('artist-search').fill(name)
  await artistCard(page, name).waitFor()
}
const shownCount = async (page: Page) => {
  const count = page.getByTestId('artist-count')
  await expect(count).toHaveText(/[\d,]+ 位/)
  return Number((await count.textContent())!.match(/([\d,]+) 位/)![1].replace(/,/g, ''))
}

test('画师库：切到全部后按 F 保留未收录画师的收藏', async ({ page }) => {
  const name = 'missing k2 artist'
  await page.evaluate(async (name) => (await window.__peImport('/src/store/library.ts')).useLibrary.getState().toggleInCollection('fav', name), name)
  await openArtists(page)
  const fav = page.getByTestId('artist-filter-fav')
  await fav.click()
  await artistCard(page, name).click()
  await expect(page.getByTestId('artist-detail')).toBeVisible()
  await page.getByTestId('artist-filter-all').click()
  await expect(page.getByTestId('artist-detail')).toHaveCount(0)
  await page.keyboard.press('f')
  await fav.click()
  await expect(artistCard(page, name)).toBeVisible()
  await expect(page.getByTestId('artist-detail')).toHaveCount(0)
})

test('画师库：卡片复制、点开详情、切换、Esc', async ({ page }) => {
  await openArtists(page)
  const dairi = artistCard(page, 'dairi')
  await expect(dairi.getByTestId('artist-media').locator('img')).toHaveCount(3)
  await dairi.getByTestId('artist-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('artist:dairi')
  await expect(page.getByTestId('artist-detail')).toHaveCount(0)
  await dairi.click()
  const detail = page.getByTestId('artist-detail')
  await expect(detail.getByTestId('artist-detail-name')).toHaveText('artist:dairi')
  await expect(dairi).toHaveAttribute('data-selected', '')
  await expect(detail.getByTestId('artist-danbooru')).toHaveAttribute('href', 'https://danbooru.donmai.us/artists/show_or_new?name=dairi')
  await expect(detail.getByTestId('artist-danbooru')).toHaveAttribute('target', '_blank')
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await detail.getByTestId('artist-detail-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('artist:dairi')
  await artistCard(page, 'ebifurya').click()
  await expect(detail.getByTestId('artist-detail-name')).toHaveText('artist:ebifurya')
  await expect(dairi).not.toHaveAttribute('data-selected', '')
  await artistCard(page, 'ebifurya').click()
  await expect(detail).toHaveCount(0)
  await artistCard(page, 'ebifurya').click()
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
})

test('画师库：gallery 手动切换，不自动翻', async ({ page }) => {
  await openArtists(page)
  await artistCard(page, 'dairi').click()
  const counter = page.getByTestId('gallery-counter')
  await expect(counter).toHaveText(/^1 \/ \d+$/)
  await page.getByTestId('artist-gallery').hover()
  await expect(page.getByTestId('gallery-next')).toHaveCSS('opacity', '1')
  await page.getByTestId('gallery-next').click()
  await expect(counter).toHaveText(/^2 \//)
  await page.getByTestId('gallery-prev').click()
  await page.getByTestId('gallery-prev').click()
  await expect(counter).not.toHaveText(/^(1|2) \//)
  const before = await counter.textContent()
  await page.mouse.move(2, 890)
  await page.waitForTimeout(4500)
  await expect(counter).toHaveText(before!)
})

test('画师库：点作品图放大看，可翻页；Esc 只关放大', async ({ page }) => {
  await openArtists(page)
  await artistCard(page, 'dairi').click()
  const n = Number((await page.getByTestId('gallery-counter').textContent())!.split('/')[1])
  await page.getByTestId('artist-slide').first().click()
  const box = page.getByTestId('artist-lightbox')
  await expect(box).toBeVisible()
  await expect(page.getByTestId('lightbox-counter')).toHaveText(`1 / ${n}`)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByTestId('lightbox-counter')).toHaveText(`3 / ${n}`)
  await page.getByTestId('lightbox-prev').click()
  await expect(page.getByTestId('lightbox-counter')).toHaveText(`2 / ${n}`)
  await page.screenshot({ path: `${SHOTS}/artist-lightbox.png` })
  await page.keyboard.press('Escape')
  await expect(box).toHaveCount(0)
  await expect(page.getByTestId('artist-detail')).toBeVisible()
  await expect(page.getByTestId('gallery-counter')).toHaveText(`2 / ${n}`)
  await page.getByTestId('artist-slide').nth(1).click()
  await page.mouse.click(30, 450)
  await expect(box).toHaveCount(0)
})

test('画师库：链接只留精选平台，Danbooru 排第一，站点图标 + 名字', async ({ page }) => {
  await openArtists(page)
  await findArtist(page, 'ciloranko')
  await artistCard(page, 'ciloranko').click()
  const links = page.getByTestId('artist-links').getByRole('link')
  await expect(links).not.toHaveCount(1)
  const labels = (await links.allTextContents()).map((t) => t.trim())
  expect(labels[0]).toBe('Danbooru')
  expect(labels).toEqual(expect.arrayContaining(['pixiv', 'X', '微博', 'LOFTER']))
  expect(labels).not.toContain('米画师')
  expect(new Set(labels).size).toBe(labels.length)
  await expect(page.getByTestId('artist-danbooru')).toHaveAttribute('href', 'https://danbooru.donmai.us/artists/show_or_new?name=ciloranko')
  await expect(page.getByTestId('artist-links').locator('img').first()).toBeVisible()
  await expect(page.getByTestId('artist-detail').locator('input[type=file]')).toHaveCount(0)
})

test('画师库：收藏筛选、按题材搜、搜其他名字、备注、NSFW 开关', async ({ page }) => {
  await openArtists(page)
  const total = await shownCount(page)
  expect(total).toBeGreaterThan(40_000)
  await artistCard(page, 'ebifurya').hover()
  await artistCard(page, 'ebifurya').getByTestId('artist-star').click()
  await artistCard(page, 'dairi').click()
  await page.getByTestId('artist-detail-star').click()
  await expect(artistCard(page, 'dairi').getByTestId('artist-star')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('artist-filter-fav').click()
  await expect(page.getByTestId('artist-card')).toHaveCount(2)
  await page.getByTestId('artist-filter-all').click()
  await page.getByTestId('artist-note').fill('线条干净，适合 0.8')
  await page.getByTestId('artist-note').blur()
  await artistCard(page, 'ebifurya').click()
  await artistCard(page, 'dairi').click()
  await expect(page.getByTestId('artist-note')).toHaveValue('线条干净，适合 0.8')
  await page.getByTestId('artist-search').fill('纪奈啾')
  await expect(page.getByTestId('artist-card')).toHaveCount(1)
  await expect(artistCard(page, 'ciloranko')).toBeVisible()
  await artistCard(page, 'ciloranko').click()
  const topic = (await page.getByTestId('artist-topic').first().locator('.chip-text').textContent())!
  const asked = page.waitForRequest((r) => new URL(r.url()).searchParams.get('search[category]') === 'artist')
  await page.getByTestId('artist-topic').first().click()
  await expect(page.getByTestId('artist-search')).toHaveValue(topic)
  await asked
  await expect(artistCard(page, 'ciloranko')).toBeVisible()
  expect(await shownCount(page)).toBeLessThan(total)
  await findArtist(page, 'as109')
  await artistCard(page, 'as109').click()
  await expect(page.getByTestId('artist-detail')).toContainText('NSFW 为主')
  await page.getByTestId('artist-search').fill('kedama milk')
  await expect(page.getByTestId('artist-empty')).toBeVisible()
  await expect(page.getByTestId('artist-nsfw')).toHaveCount(0)
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-nsfw').click()
  await page.getByTestId('page-artists').click()
  await findArtist(page, 'kedama milk')
  await artistCard(page, 'kedama milk').click()
  await expect(page.getByTestId('artist-detail-name')).toHaveText('artist:kedama milk')
  await page.getByTestId('artist-search').fill('')
  await expect.poll(() => shownCount(page)).toBeGreaterThan(total)
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-nsfw').click()
  await page.getByTestId('page-artists').click()
  await page.getByTestId('artist-search').fill('kedama milk')
  await expect(page.getByTestId('artist-empty')).toBeVisible()
  await page.getByTestId('artist-search').fill('')
  await expect(page.getByTestId('artist-detail')).toHaveCount(0)
  await page.screenshot({ path: `${SHOTS}/artists.png` })
})

test('画师库：放大查看完整显示在屏幕里，不超过原图分辨率', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 })
  await openArtists(page)
  await artistCard(page, 'dairi').click()
  await page.getByTestId('artist-slide').first().click()
  const frame = page.getByTestId('lightbox-frame')
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(300)
    const b = (await frame.boundingBox())!
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.y).toBeGreaterThanOrEqual(0)
    expect(b.x + b.width).toBeLessThanOrEqual(1440)
    expect(b.y + b.height).toBeLessThanOrEqual(760)
    for (const img of await frame.locator('img').all()) {
      const ib = (await img.boundingBox())!
      expect(Math.abs(ib.width - b.width)).toBeLessThan(1)
      expect(Math.abs(ib.height - b.height)).toBeLessThan(1)
    }
    await page.keyboard.press('ArrowRight')
  }
})

test('画师库：详情的复制按钮和导出栏同款，成功后变成「已复制」', async ({ page }) => {
  await openArtists(page)
  await artistCard(page, 'dairi').click()
  const btn = page.getByTestId('artist-detail-copy')
  await expect(btn).toHaveText('复制')
  await expect(btn).toHaveCSS('height', '28px')
  await expect(page.getByTestId('artist-detail-star')).toHaveCSS('height', '28px')
  await btn.click()
  await expect(btn).toHaveText('已复制')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('artist:dairi')
  await expect(btn).toHaveText('复制', { timeout: 2500 })
})

test('画师库：排序方式 + 升降序切换，记在偏好里', async ({ page }) => {
  await openArtists(page, undefined, true)
  const names = () => page.getByTestId('artist-name').allTextContents()
  const byPop = await names()
  expect(byPop[0]).toBe('bluefield')
  await expect(page.getByTestId('artist-sort')).toHaveText('代表作人气')
  await expect(page.getByTestId('artist-sort-dir')).toHaveAttribute('aria-label', '人气高的在前')
  await page.getByTestId('artist-sort').click()
  await expect(page.getByTestId('artist-sort-menu').getByRole('menuitemradio')).toHaveText(['作品数', '代表作人气', '好评率', '总人气', '名称'])
  await page.getByTestId('artist-sort-count').click()
  await expect.poll(names).not.toEqual(byPop)
  const byCount = await names()
  expect(byCount[0]).toBe('dairi')
  await page.getByTestId('artist-sort').click()
  await expect(page.getByTestId('artist-sort-added')).toHaveCount(0)
  await page.getByTestId('artist-sort-name').click()
  const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  await expect.poll(names).not.toEqual(byCount)
  const az = await names()
  await expect(page.getByTestId('artist-sort')).toHaveText('名称')
  await expect(page.getByTestId('artist-sort-dir')).toHaveAttribute('aria-label', 'A → Z')
  expect(az).toEqual([...az].sort(byCode))
  await page.getByTestId('artist-sort-dir').click()
  await expect.poll(names).not.toEqual(az)
  const za = await names()
  expect(za).toEqual([...za].sort(byCode).reverse())
  expect(byCode(za[0], az[az.length - 1])).toBe(1)
  await page.reload()
  await artistCard(page, za[0]).waitFor()
  expect(await names()).toEqual(za)
})

test('画师库：自定义合集——右键加入、新建、改名 / 描述、加入时间排序、删除可撤销', async ({ page }) => {
  await openArtists(page)
  await artistCard(page, 'dairi').click({ button: 'right' })
  await page.getByTestId('artist-menu-collections').hover()
  await page.getByTestId('collection-check-new').click()
  const title = page.getByTestId('collection-title-input')
  await expect(title).toBeFocused()
  await page.keyboard.type('厚涂')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('collection-title')).toHaveText('厚涂')
  await expect(page.getByTestId('artist-card')).toHaveCount(1)
  await page.getByTestId('collection-desc').click()
  await page.keyboard.type('不要')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('collection-desc')).toHaveText('添加描述…')
  await page.getByTestId('collection-desc').click()
  await page.keyboard.type('笔触明显')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('collection-desc')).toHaveText('笔触明显')
  await page.getByTestId('artist-filter-all').click()
  await artistCard(page, 'ebifurya').click()
  await page.getByTestId('artist-detail-collections').click()
  await page.getByTestId('collection-check').filter({ hasText: '厚涂' }).click()
  await page.getByTestId('collection-check').filter({ hasText: '收藏' }).click()
  await expect(page.getByTestId('collection-check').filter({ hasText: '厚涂' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('artist-detail')).toBeVisible()
  await expect(artistCard(page, 'ebifurya').getByTestId('artist-star')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('artist-filter-collection').click()
  await page.getByTestId('artist-sort').click()
  await page.getByTestId('artist-sort-added').click()
  expect(await page.getByTestId('artist-name').allTextContents()).toEqual(['ebifurya', 'dairi'])
  const favorites = page.getByTestId('artist-filter-fav')
  const beforeDelete = await favorites.innerText()
  await page.getByTestId('collection-menu').click()
  await page.getByTestId('collection-delete').click()
  await expect(page.getByRole('alertdialog')).toContainText('删除合集「厚涂」')
  await expect(page.locator('[role=menu]')).toHaveCount(0)
  await page.getByTestId('confirm-cancel').press('f')
  await expect(favorites).toHaveText(beforeDelete, { useInnerText: true })
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByTestId('artist-filter-collection')).toHaveCount(0)
  await expect(page.getByTestId('artist-filter-all')).toHaveAttribute('data-state', 'active')
  await page.getByRole('button', { name: '撤销' }).click()
  await expect(page.getByTestId('collection-title')).toHaveText('厚涂')
  await expect(page.getByTestId('artist-card')).toHaveCount(2)
})

test('画师库：常画题材最多 20 个，不重复上下位词（预存的、现问 Danbooru 的都一样）', async ({ page }) => {
  await openArtists(page)
  for (const name of ['kantoku', 'ciloranko']) {
    await findArtist(page, name)
    await artistCard(page, name).click()
    await page.getByTestId('artist-topics').waitFor()
    const topics = await page.getByTestId('artist-topic').locator('.chip-text').allTextContents()
    expect(topics.length).toBeGreaterThan(10)
    expect(topics.length).toBeLessThanOrEqual(20)
    if (topics.includes('plaid skirt')) for (const general of ['plaid clothes', 'skirt']) expect(topics).not.toContain(general)
  }
})

test('画师库：旧存档迁移——收藏（favoritedAt）变成内置合集，mock 对不上的名字换成 Danbooru 的', async ({ page }) => {
  await page.evaluate(async () => {
    const artists = { wlop: { favoritedAt: 2, note: '旧备注' }, huke: { favoritedAt: 1 }, askzy: { favoritedAt: 3, note: '改名前的备注' } }
    ;(await window.__peImport('/src/store/storage.ts')).safeStorage.setItem('pe:library', JSON.stringify({ state: { artists }, version: 3 }))
  })
  await page.reload()
  await routeDanbooru(page)
  await page.getByTestId('page-artists').click()
  await expect(page.getByTestId('artist-filter-fav')).toContainText('3')
  await page.getByTestId('artist-filter-fav').click()
  await page.getByTestId('artist-sort').click()
  await page.getByTestId('artist-sort-added').click()
  await expect(page.getByTestId('artist-name')).toHaveText(['ask (askzy)', 'wlop', 'huke'])
  await artistCard(page, 'wlop').click()
  await expect(page.getByTestId('artist-note')).toHaveValue('旧备注')
  await artistCard(page, 'ask (askzy)').click()
  await expect(page.getByTestId('artist-note')).toHaveValue('改名前的备注')
})

test('画师库：只给视野里的卡片问 Danbooru；问过的存在本地，刷新后不再问', async ({ page }) => {
  test.setTimeout(60_000)
  const log: string[] = []
  await openArtists(page, log)
  const posts = () => log.filter((u) => u.startsWith('/posts.json'))
  expect(posts(), '第一屏是预存的，不问').toHaveLength(0)
  await page.getByTestId('artist-sort').click()
  await page.getByTestId('artist-sort-name').click()
  await expect.poll(() => posts().length).toBeGreaterThan(5)
  let last = -1
  await expect.poll(() => { const n = posts().length; const same = n === last; last = n; return same }, { intervals: [1300], timeout: 20000 }).toBe(true)
  const visible = await page.getByTestId('artist-card').evaluateAll((cards) => cards.filter((c) => {
    const r = c.getBoundingClientRect()
    return r.bottom > 0 && r.top < innerHeight
  }).length)
  const asked = posts().length
  expect(asked, `问了 ${asked} 个，视野里 ${visible} 张`).toBeLessThanOrEqual(visible)
  const firstScreen = await page.getByTestId('artist-name').allTextContents()
  await page.getByTestId('artist-page-jump').fill('400')
  await page.getByTestId('artist-page-jump').press('Enter')
  await expect(page.getByTestId('artist-pager').locator('[aria-current="page"]')).toHaveText('400')
  await page.waitForTimeout(1500)
  expect(posts().length - asked).toBeLessThanOrEqual(visible)
  const before = posts().length
  await page.reload()
  await artistCard(page, firstScreen[0]).waitFor()
  await page.waitForTimeout(1500)
  const tagOf = (u: string) => new URL('https://x' + u).searchParams.get('tags')!.split(' ')[0]
  const again = posts().slice(before).map(tagOf)
  expect(again.filter((t) => firstScreen.some((n) => n.replace(/ /g, '_') === t)), '刷新后第一屏没再问').toEqual([])
})

test('画师库：翻页——每页 60 位、页码条、跳至第几页，换页回到顶上；换排序 / 搜索回到第 1 页；翻页不往选中的卡片滚', async ({ page }) => {
  await openArtists(page)
  const total = await shownCount(page)
  const pages = Math.ceil(total / 60)
  const pager = page.getByTestId('artist-pager')
  const current = pager.locator('[aria-current="page"]')
  const vp = page.locator('[data-testid="artists-page"] [data-slot="scroll-area-viewport"]').first()
  const scrollTop = () => vp.evaluate((el) => el.scrollTop)
  const pageNames = async () => {
    const seen = new Set<string>()
    await vp.evaluate((el) => el.scrollTo(0, 0))
    for (let i = 0; i < 40; i++) {
      for (const n of await page.getByTestId('artist-name').allTextContents()) seen.add(n)
      const end = await vp.evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 2)
      if (end) break
      await vp.evaluate((el) => el.scrollBy(0, 500))
      await page.waitForTimeout(60)
    }
    return seen
  }
  await expect(pager.getByTestId('artist-page')).toHaveText(['1', '2', '3', '4', '5', String(pages)])
  await expect(current).toHaveText('1')
  await expect(page.getByTestId('artist-page-prev')).toBeDisabled()
  const p1 = await pageNames()
  expect(p1.size).toBe(60)
  expect(p1.has('dairi')).toBe(true)
  await page.getByTestId('artist-page-next').click()
  await expect(current).toHaveText('2')
  expect(await scrollTop()).toBe(0)
  await expect(page.getByTestId('artist-card').first()).not.toContainText('dairi')
  const p2 = await pageNames()
  expect(p2.size).toBe(60)
  expect([...p2].filter((n) => p1.has(n))).toEqual([])
  await pager.getByTestId('artist-page').filter({ hasText: /^5$/ }).click()
  await expect(pager.getByTestId('artist-page')).toHaveText(['1', '4', '5', '6', String(pages)])
  await expect(pager.locator('[data-slot="pagination-ellipsis"]')).toHaveCount(2)
  await page.getByTestId('artist-page-jump').fill('99999')
  await page.getByTestId('artist-page-jump').press('Enter')
  await expect(current).toHaveText(String(pages))
  await expect(page.getByTestId('artist-page-next')).toBeDisabled()
  await expect(page.getByTestId('artist-page-jump')).toHaveValue('')
  expect((await pageNames()).size).toBe(total - (pages - 1) * 60)
  await page.getByTestId('artist-sort-dir').click()
  await expect(current).toHaveText('1')
  await page.getByTestId('artist-sort-dir').click()
  await expect(current).toHaveText('1')
  await vp.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await artistCard(page, [...p1].at(-1)!).click()
  await expect(page.getByTestId('artist-detail')).toBeVisible()
  await page.waitForTimeout(500)
  await page.getByTestId('artist-page-next').click()
  await page.waitForTimeout(500)
  expect(await scrollTop()).toBe(0)
  await page.getByTestId('artist-page-prev').click()
  await expect(current).toHaveText('1')
  await page.waitForTimeout(500)
  expect(await scrollTop(), '翻回选中的卡片那一页也停在顶上').toBe(0)
  await expect(page.getByTestId('artist-detail')).toBeVisible()
  await page.getByTestId('artist-search').fill('ciloranko')
  await artistCard(page, 'ciloranko').waitFor()
  await expect(pager).toHaveCount(0)
  await page.getByTestId('artist-search').fill('')
  await expect(current).toHaveText('1')
})

// Absolutely positioned sr-only text can escape ScrollArea's clipping and enlarge the document unless the viewport is positioned.
test('各页面网页本身不比窗口高：画师库网格滚到底再滚，界面不动', async ({ page }) => {
  const docHeight = () => page.evaluate(() => ({ h: document.scrollingElement!.scrollHeight, top: document.scrollingElement!.scrollTop, inner: innerHeight }))
  await openArtists(page)
  await expect(page.getByTestId('artist-pager')).toBeVisible()
  const vp = page.locator('[data-testid="artists-page"] [data-slot="scroll-area-viewport"]').first()
  await vp.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await page.mouse.move(700, 400)
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 200)
  await page.waitForTimeout(300)
  let d = await docHeight()
  expect(d.h).toBe(d.inner)
  expect(d.top).toBe(0)
  await page.getByTestId('artist-page-next').click()
  await page.getByTestId('artist-card').first().click()
  await page.waitForTimeout(300)
  d = await docHeight()
  expect([d.h, d.top]).toEqual([d.inner, 0])
  for (const p of ['page-editor', 'page-discover', 'page-gacha', 'page-library', 'rail-settings']) {
    await page.getByTestId(p).click()
    await page.waitForTimeout(300)
    d = await docHeight()
    expect(d.h, p).toBe(d.inner)
  }
})

test('画师库：Danbooru 回 429 时整个队列先停，过一会儿接着问', async ({ page }) => {
  let first = true
  const times: number[] = []
  await routeDanbooru(page)
  await page.route(/danbooru\.donmai\.us\/posts\.json/, (route) => {
    times.push(Date.now())
    if (first) {
      first = false
      return route.fulfill({ status: 429, headers: { 'access-control-allow-origin': '*' }, body: '{}' })
    }
    return route.fallback()
  })
  await page.getByTestId('page-artists').click()
  await findArtist(page, 'ciloranko')
  await expect(artistCard(page, 'ciloranko').getByTestId('artist-media').locator('img')).toHaveCount(3, { timeout: 10_000 })
  expect(times.length).toBeGreaterThanOrEqual(2)
  expect(times[1] - times[0], '429 以后至少停 2 秒').toBeGreaterThanOrEqual(1900)
  errors = errors.filter((e) => !e.includes('status of 429'))
})

test('编辑器补全认画师库的画师：打 kanto 出 artist:kantoku，手打 artist:xxx 照样能用', async ({ page }) => {
  const sec = section(page, '主体')
  const input = sec.getByTestId('tag-input')
  const suggest = page.getByTestId('tag-suggest')
  await input.click()
  await input.pressSequentially('kanto', { delay: 20 })
  await expect(suggest.getByRole('option').first()).toContainText('kantoku')
  await input.press('Tab')
  await expect(chip(sec, 'kantoku').locator('.chip-prefix')).toHaveText('artist:')
  await chip(sec, 'kantoku').click()
  await expect(inspector(page)).toContainText('2k 张作品')
  await input.click()
  await input.pressSequentially('artist:nobody here', { delay: 10 })
  await input.press('Enter')
  await expect(chip(sec, 'nobody here').locator('.chip-prefix')).toHaveText('artist:')
  await expect(chip(sec, 'nobody here')).not.toHaveAttribute('data-unknown', '')
})

test('设计台：滑杆实时改 token，编辑器同步', async ({ page }) => {
  await page.getByTestId('page-playground').click()
  const slider = page.getByTestId('ctl--chip-h').getByRole('slider')
  await slider.focus()
  for (let i = 0; i < 4; i++) await slider.press('ArrowRight')
  await page.screenshot({ path: `${SHOTS}/playground.png` })
  await page.getByTestId('page-editor').click()
  await expect(chip(page, 'smile')).toHaveCSS('height', '28px')
})

test('浅色主题截图', async ({ page }) => {
  await page.getByTestId('theme-toggle').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await chip(page, 'cherry blossoms').click()
  await page.screenshot({ path: `${SHOTS}/light.png` })
})

test('窄屏 390px：页面不横向滚动，编辑区可见', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  await expect(chip(page, 'smile')).toBeInViewport()
  await page.screenshot({ path: `${SHOTS}/narrow.png` })
})

test('双击权重数字 = 重置为 1，不进入编辑；双击文字照常编辑', async ({ page }) => {
  const c = chip(page, 'cherry blossoms')
  await expect(c.getByTestId('chip-weight')).toHaveText('1.2')
  await c.getByTestId('chip-weight').dblclick()
  await expect(c.getByTestId('chip-weight')).toHaveCount(0)
  await expect(page.getByTestId('chip-edit')).toHaveCount(0)
  await expect(exportBase(page)).toContainText('cherry blossoms, 1.2::petals::')
  await page.mouse.move(5, 5)
  await page.keyboard.press(`${mod}+z`)
  await expect(c.getByTestId('chip-weight')).toHaveText('1.2')
  await c.locator('.chip-text').dblclick()
  await expect(page.getByTestId('chip-edit')).toBeVisible()
})

test('Inspector 滑条：双击圆点归 1', async ({ page }) => {
  await chip(page, 'cherry blossoms').click()
  await inspector(page).getByTestId('weight-slider').locator('[data-slot=slider-thumb]').dblclick()
  await expect(page.getByTestId('inspector-weight-input')).toHaveValue('1.00')
  await expect(chip(page, 'cherry blossoms').getByTestId('chip-weight')).toHaveCount(0)
})

test('双击编辑时 chip 保持原宽，打字变短后面的 chip 不挪动', async ({ page }) => {
  const id = await chip(page, 'very aesthetic').getAttribute('data-chip-id')
  const c = page.locator(`[data-chip-id="${id}"]`)
  const next = chip(page, 'masterpiece')
  const w0 = (await c.boundingBox())!.width
  const x0 = (await next.boundingBox())!.x
  await c.locator('.chip-text').dblclick()
  await page.keyboard.type('a')
  expect((await c.boundingBox())!.width).toBeGreaterThanOrEqual(w0 - 1)
  expect(Math.abs((await next.boundingBox())!.x - x0)).toBeLessThan(1)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('chip-edit')).toHaveCount(0)
})

test('替换候选：同档在前、按档位顺序；正面框里不出 UC 词和数据集噪声', async ({ page }) => {
  await chip(page, 'very aesthetic').click()
  const names = await inspector(page).getByTestId('related-chip').locator('.chip-text').allTextContents()
  expect(names.slice(0, 4)).toEqual(['top aesthetic', 'aesthetic', 'displeasing', 'very displeasing'])
  for (const bad of ['lowres', 'jpeg artifacts', 'commentary request', 'translated']) expect(names).not.toContain(bad)
  await inspector(page).getByTestId('related-chip').filter({ hasText: 'aesthetic' }).filter({ hasNotText: 'top' }).filter({ hasNotText: 'very' }).click()
  await expect(chip(page, 'aesthetic')).toHaveCount(1)
  await expect(chip(page, 'very aesthetic')).toHaveCount(0)
})

test('质量标签是下拉 Standard / Light / None；旧存档（开关 + 角色位置）自动升级', async ({ page }) => {
  await openParams(page)
  await expect(page.getByTestId('quality-preset')).toContainText('Standard')
  await page.getByTestId('quality-preset').click()
  await page.getByRole('option', { name: 'None' }).click()
  await expect(page.getByTestId('quality-preset')).toContainText('None')
  await closeParams(page)
  await page.getByTestId('export-tab-json').click()
  const json = JSON.parse((await page.getByTestId('export-json').textContent())!)
  expect(json.tag_hint_qt).toBe(0)
  expect(json.v4_prompt.use_coords).toBe(false)
  await expect(page.getByTestId('character').first()).not.toContainText('位置')

  await page.evaluate(async () => {
    const store = (await window.__peImport('/src/store/storage.ts')).safeStorage
    const key = `pe:doc:${JSON.parse(store.getItem('pe:tabs')!).state.activeId}`
    const doc = JSON.parse(store.getItem(key)!)
    doc.settings = { qualityTags: false, ucPreset: 'heavy', model: 'v5-full' }
    for (const c of doc.characters) delete c.center
    doc.characters[0].position = { x: 0.3, y: 0.5 }
    store.setItem(key, JSON.stringify(doc))
  })
  await page.reload()
  await page.waitForLoadState('networkidle')
  await openParams(page)
  await expect(page.getByTestId('quality-preset')).toContainText('None')
  await expect(page.getByTestId('character').first()).not.toContainText('位置')
  await closeParams(page)
  await page.getByTestId('export-tab-json').click()
  const old = JSON.parse((await page.getByTestId('export-json').textContent())!)
  expect(old.steps).toBe(23)
  expect(old.sampler).toBe('k_euler_ancestral')
  expect(old.v4_prompt.caption.char_captions[0].centers).toEqual([{ x: 0.5, y: 0.5 }])
  expect(errors).toEqual([])
})

test('导出栏：每个框 / 每个角色一张卡片；角色卡头「角色 1 ♀ 芙莉莲」，里面正面 / 负面不缩进；空的压成一行', async ({ page }) => {
  const row = page.getByTestId('export-base.prompt')
  const btn = row.getByTestId('export-copy')
  await page.mouse.move(5, 5)
  await expect(btn).toBeVisible()
  expect(await btn.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await btn.click()
  await expect(btn).toHaveText('已复制')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('2girls, 1boy, multiple girls')
  await expect(btn).toHaveText('复制', { timeout: 3000 })

  const cards = page.getByTestId('export-cards').locator(':scope > *')
  await expect(cards).toHaveCount(5)
  const r0 = (await cards.nth(0).boundingBox())!
  const r1 = (await cards.nth(1).boundingBox())!
  expect(r1.y - (r0.y + r0.height)).toBeGreaterThanOrEqual(6)

  const chars = page.getByTestId('export-char')
  await expect(chars.nth(0).getByTestId('export-char-index')).toHaveText('角色 1')
  await expect(chars.nth(0).getByTestId('export-char-name')).toHaveText('芙莉莲')
  await expect(chars.nth(0).getByTestId('export-label')).toHaveText(['正面', '负面'])
  await expect(chars.nth(0).getByTestId(/export-.*\.uc/).getByTestId('export-empty')).toHaveText('· 空')
  await expect(chars.nth(0).getByTestId(/export-.*\.uc/).getByTestId('export-copy')).toHaveCount(0)
  const outer = (await row.getByTestId('export-label').boundingBox())!.x
  const inner = (await chars.nth(0).getByTestId('export-label').first().boundingBox())!.x
  const head = (await chars.nth(0).getByTestId('export-char-index').boundingBox())!.x
  expect(Math.abs(inner - outer)).toBeLessThan(1)
  expect(Math.abs(head - outer)).toBeLessThan(1)

  await page.getByTestId('add-character').click()
  await page.getByTestId('add-character-other').click()
  await page.getByTestId('character').nth(1).getByTestId('character-enabled').click()
  await expect(chars).toHaveCount(4)
  await expect(chars.nth(1)).toHaveAttribute('data-off', '')
  await expect(chars.nth(1).getByTestId('export-char-note')).toHaveText('未启用 · 不导出')
  await expect(chars.nth(3).getByTestId('export-char-index')).toHaveText('角色 4')
  await expect(chars.nth(3).getByTestId('export-char-name')).toHaveCount(0)
  await expect(chars.nth(3).getByTestId('export-char-note')).toHaveText('正面为空 · 负面为空')

  await page.getByTestId('copy-more').click()
  await page.getByTestId('copy-all').click()
  const all = await page.evaluate(() => navigator.clipboard.readText())
  expect(all).toContain('# 角色 1 芙莉莲 · 正面')
  expect(all).not.toContain('菲伦')
  await page.getByTestId('export-panel').screenshot({ path: `${SHOTS}/export-panel.png` })
})

test('状态栏提示跟着选中状态切换', async ({ page }) => {
  const hint = page.getByTestId('status-hint')
  await expect(hint).toHaveAttribute('data-state', 'none')
  await expect(hint).toContainText('Ctrl+K')
  await clickSectionBlank(page, '场景')
  await expect(hint).toHaveAttribute('data-state', 'section')
  await chip(page, 'smile').click()
  await expect(hint).toHaveAttribute('data-state', 'tag')
  await expect(hint).toContainText('双击权重数字重置为 1')
  const a = (await chip(page, 'smile').boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 30, a.y + a.height / 2, { steps: 6 })
  await expect(hint).toHaveAttribute('data-state', 'drag-chip')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(hint).not.toHaveAttribute('data-state', /drag/)
})

test('第一次打开就改（没动过 tab），刷新后改动还在', async ({ page }) => {
  await page.getByTestId('doc-title').fill('改过的标题')
  await chip(page, 'smile').hover()
  await chip(page, 'smile').locator('.chip-x').click()
  await page.waitForTimeout(400)
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(page.getByTestId('doc-title')).toHaveValue('改过的标题')
  await expect(chip(page, 'smile')).toHaveCount(0)
  await expect(page.getByTestId('tab')).toHaveCount(1)
})

test('双击编辑：没打字时弹「替换为」（同档在前、不含区块里已有的），点一下替换并保留权重', async ({ page }) => {
  await chip(page, 'cherry blossoms').locator('.chip-text').dblclick()
  const pop = page.getByTestId('chip-edit-suggest')
  await expect(pop).toBeVisible()
  await expect(pop).toContainText('替换为')
  const alts = await pop.getByTestId('edit-alt').locator('.chip-text').allTextContents()
  expect(alts.length).toBeGreaterThan(0)
  for (const present of ['petals', 'outdoors', 'blue sky', 'day']) expect(alts).not.toContain(present)

  await page.keyboard.press('Escape')
  await chip(page, 'very aesthetic').locator('.chip-text').dblclick()
  const q = await page.getByTestId('chip-edit-suggest').getByTestId('edit-alt').locator('.chip-text').allTextContents()
  expect(q.slice(0, 2)).toEqual(['top aesthetic', 'aesthetic'])
  for (const present of ['masterpiece', 'absurdres', 'high complexity']) expect(q).not.toContain(present)
  await page.getByTestId('chip-edit-suggest').getByTestId('edit-alt').filter({ has: page.locator('.chip-text').getByText('aesthetic', { exact: true }) }).click()
  await expect(chip(page, 'aesthetic')).toHaveCount(1)
  await expect(page.getByTestId('chip-edit')).toHaveCount(0)
})

test('双击编辑：Tab 等当前候选，Escape 和失焦先结束编辑', async ({ page }) => {
  const box = page.getByTestId('box-base.prompt')
  const input = page.getByTestId('chip-edit')
  const first = page.getByTestId('chip-edit-suggest').getByRole('option').first()
  for (const end of ['Escape', 'Tab', 'blur']) {
    const original = end === 'blur' ? 'long hair' : 'cherry blossoms'
    await chip(box, original).locator('.chip-text').dblclick()
    await input.fill('blue ey')
    await expect(first).toContainText('blue eyes')
    const release = await page.evaluateHandle(() => {
      const post = Worker.prototype.postMessage
      const held: (() => void)[] = []
      Worker.prototype.postMessage = function (...args: Parameters<Worker['postMessage']>) {
        const [message] = args
        const send = () => post.apply(this, args)
        if (message.type === 'search' && message.q === 'changfa') held.push(send)
        else send()
      }
      return () => {
        Worker.prototype.postMessage = post
        held.forEach((send) => send())
        return held.length
      }
    })
    await input.fill('changfa')
    await input.press('Tab')
    await expect(input).toBeFocused()
    if (end === 'Escape') await input.press('Escape')
    if (end === 'blur') await input.blur()
    expect(await release.evaluate((send) => send())).toBeGreaterThan(0)
    await page.evaluate(async () => (await window.__peImport('/src/lib/tagdb.ts')).searchTags('smile', 1))
    const expected = end === 'Tab' ? 'long hair' : end === 'blur' ? 'changfa' : original
    await expect(chip(box, expected).getByTestId('chip-weight')).toHaveText('1.2')
  }
})

test('双击编辑：打字弹和 + tag 一样的补全；中文 ↵ 按原文（不替用户改字），Tab 用候选；英文前缀 ↵ 补全；权重不变', async ({ page }) => {
  await chip(page, 'cherry blossoms').locator('.chip-text').dblclick()
  await page.keyboard.type('樱')
  const pop = page.getByTestId('chip-edit-suggest')
  await expect(pop.getByRole('option').first()).toBeVisible()
  await expect(pop.getByRole('option').first()).toContainText('cherry blossoms')
  await page.keyboard.press('Escape')
  await expect(chip(page, 'cherry blossoms').getByTestId('chip-weight')).toHaveText('1.2')

  await chip(page, 'very aesthetic').locator('.chip-text').dblclick()
  await page.keyboard.type('美观')
  await expect(pop.getByRole('option').first()).toContainText('aesthetic')
  await page.keyboard.press('Enter')
  await expect(chip(page, '美观')).toHaveAttribute('data-unknown', '')
  await chip(page, '美观').locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('美')
  await expect(pop.getByRole('option').first()).toContainText('aesthetic')
  await page.keyboard.press('Tab')
  await expect(chip(page, 'aesthetic')).toHaveCount(1)

  await chip(page, 'cherry blossoms').locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('blue ey')
  await expect(pop.getByRole('option').first()).toContainText('blue eyes')
  await page.keyboard.press('Enter')
  await expect(chip(page, 'blue eyes').getByTestId('chip-weight')).toHaveText('1.2')

  await chip(page, 'blue eyes').locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('sakura petals')
  await page.keyboard.press('Shift+Enter')
  await expect(chip(page, 'sakura petals')).toHaveCount(1)
  await expect(chip(page, 'sakura petals').getByTestId('chip-weight')).toHaveText('1.2')
})

test('拖动展开了推荐的区块：只平移不缩放（不被压扁）', async ({ page }) => {
  await clickSectionBlank(page, '质量')
  await expect(recs(page)).toBeVisible()
  await recs(page).evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)))
  const card = section(page, '质量')
  const h0 = (await card.boundingBox())!.height
  const hb = (await card.getByTestId('section-handle').boundingBox())!
  await page.mouse.move(hb.x + 5, hb.y + 5)
  await page.mouse.down()
  await page.mouse.move(hb.x + 5, hb.y - 60, { steps: 8 })
  await page.mouse.move(hb.x + 5, hb.y - 220, { steps: 12 })
  await page.waitForTimeout(120)
  const t = await card.evaluate((el) => el.style.transform)
  expect(t).not.toMatch(/scale/)
  expect(Math.abs((await card.boundingBox())!.height - h0)).toBeLessThan(1)
  await page.mouse.up()
})

test('tag 面板滑条：权重 1 在正中间', async ({ page }) => {
  await chip(page, 'smile').click()
  const slider = (await inspector(page).getByTestId('weight-slider').boundingBox())!
  const thumb = (await inspector(page).getByTestId('weight-slider').locator('[data-slot=slider-thumb]').boundingBox())!
  expect(Math.abs(thumb.x + thumb.width / 2 - (slider.x + slider.width / 2))).toBeLessThan(slider.width * 0.03)
})

test('选中上面区块的 tag 后，双击下面区块的 tag：位置不跳，直接进入编辑（旧推荐多留一会再收）', async ({ page }) => {
  await chip(page, 'cherry blossoms').click()
  await expect(recs(page)).toBeVisible()
  await recs(page).evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)))
  const target = chip(page, 'very aesthetic').locator('.chip-text')
  const b = (await target.boundingBox())!
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  const b1 = (await target.boundingBox())!
  expect(Math.abs(b1.y - b.y), `before ${b.y} after ${b1.y}`).toBeLessThan(1)
  await target.dblclick()
  await expect(page.getByTestId('chip-edit')).toHaveValue('very aesthetic')
  await expect(page.getByTestId('section-name-input')).toHaveCount(0)
  await expect(page.getByTestId('section-recs-closing')).toHaveCount(0)
  await expect(recs(page)).toHaveAttribute('data-for', (await section(page, '质量').getAttribute('data-section-id'))!)
})

test('全局显示语言：中文在前时补全、tag 面板标题、模板预览都是中文在前', async ({ page }) => {
  await pickLang(page, 'zh-en')
  await section(page, '主体').getByTestId('tag-input').fill('美')
  const first = page.getByTestId('tag-suggest').getByRole('option').first().locator('.tn')
  await expect(first).toBeVisible()
  const order = await first.evaluate((el) => [...el.children].map((c) => ({ cls: c.className, order: getComputedStyle(c).order, x: c.getBoundingClientRect().x })).sort((a, b) => a.x - b.x).map((c) => c.cls))
  expect(order).toEqual(['tn-zh', 'tn-en'])
  await page.keyboard.press('Escape')
  await chip(page, 'very aesthetic').click()
  const zh = (await page.getByTestId('inspector-zh').boundingBox())!
  const en = (await page.getByTestId('inspector-literal').boundingBox())!
  expect(zh.y).toBeLessThan(en.y)
  expect(zh.height).toBeGreaterThan(en.height)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const row = templateRow(page, '温柔微笑').first()
  await expect(row.locator('.lang-zh')).toBeVisible()
  await expect(row.locator('.lang-en')).toBeHidden()
  await pickLang(page, 'en')
  await expect(row.locator('.lang-en')).toBeVisible()
  await expect(row.locator('.lang-zh')).toBeHidden()
})

test('未识别的 tag：中性色 + 点状下划线；点它给「可能是」（按字面找），点了替换', async ({ page }) => {
  const c = chip(page, 'cherry blossoms')
  await c.locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('顶级')
  await page.keyboard.press('Enter')
  const unknown = chip(page, '顶级')
  await expect(unknown).toHaveAttribute('data-unknown', '')
  await expect(unknown).toHaveAttribute('data-cat', 'text')
  await expect(chip(page, 'petals')).not.toHaveAttribute('data-unknown', '')
  await unknown.locator('.chip-text').dblclick()
  await expect(page.getByTestId('edit-alt-title')).toContainText('可能是')
  await expect(page.getByTestId('edit-alt').first()).toContainText('top aesthetic')
  await page.keyboard.press('Escape')
  await unknown.click()
  await expect(inspector(page).getByTestId('inspector-source')).toHaveText('未识别')
  await expect(inspector(page).getByTestId('inspector-category')).toHaveCount(0)
  await expect(inspector(page).getByTestId('related')).toContainText('可能是')
  await expect(inspector(page).getByTestId('related-chip').first()).toContainText('top aesthetic')

  await unknown.locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('粉色眼睛睁开')
  await page.keyboard.press('Enter')
  const long = chip(page, '粉色眼睛睁开')
  await expect(long).toHaveCount(1)
  await expect(long.getByTestId('chip-weight')).toHaveText('1.2')
  await long.locator('.chip-text').dblclick()
  await expect(page.getByTestId('edit-alt-title')).toContainText('可能是')
  await expect(page.getByTestId('edit-alt').filter({ hasText: 'pink eyes' })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await long.click()
  await expect(inspector(page).getByTestId('related')).toContainText('可能是')
  await expect(inspector(page).getByTestId('related-chip').filter({ hasText: 'pink eyes' })).toHaveCount(1)
  await inspector(page).getByTestId('related-chip').filter({ hasText: 'wide-eyed' }).click()
  await expect(long).toHaveCount(0)
  await expect(chip(page, 'wide-eyed').getByTestId('chip-weight')).toHaveText('1.2')

  await chip(page, 'wide-eyed').locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('前后确认好日期哦')
  await page.keyboard.press('Enter')
  await chip(page, '前后确认好日期哦').click()
  await expect(inspector(page).getByTestId('related')).toContainText('未找到相近的官方 tag')
  await expect(inspector(page).getByTestId('related-chip')).toHaveCount(0)
})

test('存过的自定义写法算认得：不标未识别，双击给官方写法 + 同档', async ({ page }) => {
  await chip(page, 'smile').locator('.chip-text').dblclick()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.type('gentle smile')
  await page.keyboard.press('Shift+Enter')
  const v = chip(page, 'gentle smile')
  await expect(v).not.toHaveAttribute('data-unknown', '')
  await v.locator('.chip-text').dblclick()
  await expect(page.getByTestId('edit-alt-title')).toContainText('「smile」的自定义写法')
  await expect(page.getByTestId('edit-alt').first()).toContainText('smile')
})

test('双击编辑：输入中文马上回车、点别处都按原文，不替用户改字', async ({ page }) => {
  await chip(page, 'very aesthetic').locator('.chip-text').dblclick()
  await page.keyboard.type('美观')
  await page.keyboard.press('Enter')
  await expect(chip(page, '美观')).toHaveCount(1)
  await chip(page, 'masterpiece').locator('.chip-text').dblclick()
  await page.keyboard.type('杰作')
  await page.mouse.click(5, 5)
  await expect(chip(page, '杰作')).toHaveCount(1)
})

test('滚动条照 VS Code：鼠标进到能滚的区域就出现（不用滚），离开后 800ms 淡出', async ({ page }) => {
  const ed = page.getByTestId('editor-scroll')
  const bar = ed.locator(':scope > [data-slot=scroll-area-scrollbar]')
  const b = (await ed.boundingBox())!
  await page.mouse.move(5, b.y + 300)
  await page.waitForTimeout(300)
  await expect(bar).toHaveCount(0)
  await page.mouse.move(b.x + 40, b.y + 300)
  await expect(bar).toHaveCount(1)
  await page.waitForTimeout(1200)
  await expect(bar).toHaveAttribute('data-state', 'visible')
  await page.mouse.move(5, b.y + 300)
  await expect(bar).toHaveAttribute('data-state', 'hidden')
  await page.waitForTimeout(300)
  await expect(bar).toHaveCount(1)
  await expect(bar).toHaveCount(0, { timeout: 2000 })
})

test('拖动带推荐的区块：推荐区不会收起再重新展开一遍', async ({ page }) => {
  await chip(page, 'cherry blossoms').click()
  await expect(recs(page)).toBeVisible()
  await recs(page).evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)))
  await page.evaluate(() => {
    const w = window as unknown as { __h: number[] }
    w.__h = []
    const loop = () => {
      const el = document.querySelector('[data-testid=section-recs]')
      w.__h.push(el ? Math.round(el.getBoundingClientRect().height) : -1)
      if (w.__h.length < 90) requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  const h = (await section(page, '场景').getByTestId('section-handle').boundingBox())!
  await page.mouse.move(h.x + 5, h.y + 5)
  await page.mouse.down()
  await page.mouse.move(h.x + 5, h.y + 260, { steps: 16 })
  await page.mouse.up()
  await page.waitForTimeout(700)
  const hs = await page.evaluate(() => (window as unknown as { __h: number[] }).__h)
  expect(Math.min(...hs), hs.join(',')).toBe(Math.max(...hs))
})

test('把选中的 tag 拖到别的区块：选中跟着走，推荐换到新区块', async ({ page }) => {
  await chip(page, 'outdoors').click()
  await recs(page).evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished)))
  await drag(page, chip(page, 'outdoors'), chip(page, 'masterpiece'), { dx: 20 })
  await expect(chip(page, 'outdoors')).toHaveAttribute('data-selected', '')
  await expect(recs(page)).toHaveAttribute('data-for', (await section(page, '质量').getAttribute('data-section-id'))!)
  await expect(recs(page)).toHaveAttribute('data-mode', 'tag')
})

test('区块切成文本：整段替换、失焦拆回 chip（禁用的留着、导出跟着变）；切换状态刷新后还在；+ tag 粘长串照旧拆开', async ({ page }) => {
  const scene = section(page, '场景')
  await scene.getByTestId('section-text-toggle').click()
  const ta = scene.getByTestId('section-text')
  await expect(ta).toHaveValue('outdoors, 1.2::cherry blossoms, petals::, blue sky, day, depth of field, 0.8::light particles::, ')
  await ta.click()
  await page.keyboard.press(`${mod}+a`)
  await page.keyboard.insertText('outdoors, 1.3::cherry blossoms::, falling petals, day')
  await page.getByTestId('doc-title').click()
  await expect(exportBase(page)).toContainText('cowboy shot, outdoors, 1.3::cherry blossoms::, falling petals, day, 1.1::artist')
  await expect(ta).toHaveValue('outdoors, 1.3::cherry blossoms::, falling petals, day, ')

  await page.waitForTimeout(400)
  await page.reload()
  await page.waitForLoadState('networkidle')
  await expect(section(page, '场景').getByTestId('section-text')).toHaveCount(1)
  await section(page, '场景').getByTestId('section-text-toggle').click()
  expect(await chipTexts(section(page, '场景'))).toEqual(['outdoors', 'cherry blossoms', 'cloud', 'falling petals', 'day'])

  const input = section(page, '主体').getByTestId('tag-input')
  await input.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('text', 'red eyes, 1.1::long hair::')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  expect((await chipTexts(section(page, '主体'))).slice(-2)).toEqual(['red eyes', 'long hair'])
})

test('区块的开关：在头部最右边、和标题行对齐；关 = 不导出，头部别的变淡、开关不变淡；点它不改选中', async ({ page }) => {
  const s = section(page, '画师')
  const sw = s.getByTestId('section-enabled')
  const [wb, sb, hb] = [await sw.boundingBox(), await s.boundingBox(), await s.locator('.section-head').boundingBox()]
  expect(wb!.x + wb!.width).toBeLessThan(sb!.x + sb!.width)
  expect(sb!.x + sb!.width - (wb!.x + wb!.width)).toBeLessThan(16)
  expect(Math.abs(wb!.y + wb!.height / 2 - (hb!.y + hb!.height / 2))).toBeLessThan(2)
  await sw.click()
  await expect(s).toHaveAttribute('data-muted', '')
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('assistant')).toHaveAttribute('data-mode', 'library')
  await expect.poll(() => s.getByTestId('section-name').evaluate((el) => getComputedStyle(el).opacity)).toBe('0.55')
  expect(await sw.evaluate((el) => getComputedStyle(el.parentElement!).opacity)).toBe('1')
  expect(await s.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  await expect(s.getByText('未启用 · 不导出')).toBeVisible()
  await expect(exportBase(page)).not.toContainText('kantoku')
  await sw.click()
  await expect(exportBase(page)).toContainText('kantoku')
})

const charNames = (page: Page) => page.getByTestId('character-name').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value || (e as HTMLInputElement).placeholder))
const charTplRow = (page: Page, name: string) => page.getByTestId('char-tpl-row').filter({ has: page.getByTestId('char-tpl-name').getByText(name, { exact: true }) })
async function selectCharacter(page: Page, i: number) {
  const c = page.getByTestId('character').nth(i)
  await c.scrollIntoViewIfNeeded()
  const h = (await c.locator('.char-preview').boundingBox())!
  await page.mouse.click(h.x + h.width / 2, h.y + h.height / 2)
}

test('模板库分段 [区块 | 角色]，角色按作品分组；单击展开详情，[添加] 加到末尾、不改选中、toast 撤销；拖进角色区落在卡片上半 = 插到它前面', async ({ page }) => {
  await expect(page.getByTestId('library-tab-characters')).toContainText('7')
  await page.getByTestId('library-tab-characters').click()
  await expect(page.getByTestId('work-row').nth(2)).toContainText('葬送的芙莉莲')
  await charTplRow(page, '辛美尔').click()
  await expect(page.getByTestId('char-tpl-details')).toBeVisible()
  await expect(page.getByTestId('char-tpl-add')).toContainText('添加到角色末尾')
  await page.getByTestId('char-tpl-add').click()
  expect(await charNames(page)).toEqual(['芙莉莲', '菲伦', '修塔尔克', '辛美尔'])
  await expect(page.getByTestId('assistant')).toHaveAttribute('data-mode', 'library')
  await page.locator('[data-sonner-toast]').filter({ hasText: '已添加角色' }).getByRole('button', { name: '撤销' }).click()
  expect(await charNames(page)).toEqual(['芙莉莲', '菲伦', '修塔尔克'])
  await charTplRow(page, '辛美尔').click()
  await page.getByTestId('character').nth(1).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const card = page.getByTestId('character').nth(1)
  await drag(page, charTplRow(page, '辛美尔'), card, { dy: -((await card.boundingBox())!.height / 2) + 30 })
  expect(await charNames(page)).toEqual(['芙莉莲', '辛美尔', '菲伦', '修塔尔克'])
  await expect(page.locator('.char-card[data-insert]')).toHaveCount(0)
  await page.keyboard.press(`${mod}+z`)
  expect(await charNames(page)).toEqual(['芙莉莲', '菲伦', '修塔尔克'])
})

test('角色来自角色模板 / 改过（改 tag 算、改颜色不算，Ctrl+Z 撤回去才回来）；保存框覆盖 + toast 撤销；相关角色单击插到后面', async ({ page }) => {
  await selectCharacter(page, 0)
  const insp = page.getByTestId('character-inspector')
  await expect(insp.getByTestId('character-source')).toContainText('来自角色模板 芙莉莲')
  await expect(insp.getByTestId('character-work-value')).toHaveText('葬送的芙莉莲')
  await expect(insp.getByTestId('related-characters').getByTestId('char-tpl-name')).toHaveText(['辛美尔'])
  await insp.getByTestId('related-characters').getByTestId('char-tpl-row').click()
  expect(await charNames(page)).toEqual(['芙莉莲', '辛美尔', '菲伦', '修塔尔克'])
  await expect(insp.getByTestId('character-inspector-name')).toHaveValue('芙莉莲')
  await page.keyboard.press(`${mod}+z`)
  await insp.getByTestId('character-inspector-color').nth(1).click()
  await expect(insp.getByTestId('character-source')).toHaveCount(1)
  await page.keyboard.press(`${mod}+z`)
  await chip(page.getByTestId('character').first(), 'earrings').click()
  await page.keyboard.press('Delete')
  await selectCharacter(page, 0)
  await expect(insp.getByTestId('character-edited-hint')).toHaveText('从角色模板「芙莉莲」添加后已修改')
  await expect(insp.getByTestId('character-source')).toHaveCount(0)
  await page.keyboard.press(`${mod}+z`)
  await expect(insp.getByTestId('character-source')).toHaveCount(1)
  // 菲伦 only adds a 防串色 section to the template's own: still 来自; saving with the template's name overwrites it.
  await selectCharacter(page, 1)
  await expect(insp.getByTestId('character-source')).toContainText('来自角色模板 菲伦')
  await insp.getByTestId('character-inspector-save').click()
  await page.getByTestId('char-save-name').fill('菲伦')
  await expect(page.getByTestId('char-save-hint')).toHaveText('将覆盖角色模板「菲伦」')
  await page.getByTestId('char-save-run').click()
  await expect(insp.getByTestId('character-source')).toContainText('来自角色模板 菲伦')
  await page.locator('[data-sonner-toast]').filter({ hasText: '已覆盖角色模板' }).getByRole('button', { name: '撤销' }).click()
  await expect(insp.getByTestId('character-source')).toContainText('来自角色模板 菲伦')
})

const libNode = (page: Page, id: string) => page.locator(`[data-testid=lib-node][data-node="${id}"]`)
const libItem = (page: Page, name: string) => page.locator(`[data-testid=lib-item][data-name="${name}"]`)
const libCount = async (page: Page, id: string) => (await libNode(page, id).innerText()).trim().split(/\s+/).pop()

test('模板管理页 Ctrl / Shift 多选，整组拖到目录上 = 移动（浮层「等 N 个」+「移到「X」」），toast 撤销放回去', async ({ page }) => {
  await page.getByTestId('page-library').click()
  await expect(page.getByTestId('library-page')).toBeVisible()
  await libNode(page, 's:∅').click()
  await libItem(page, '雨天').click()
  await libItem(page, '圆眼镜').click({ modifiers: ['Control'] })
  await expect(page.getByTestId('lib-detail-body')).toHaveAttribute('data-state', 'multi')
  const a = (await libItem(page, '雨天').boundingBox())!
  const b = (await libNode(page, 's:场景').boundingBox())!
  await page.mouse.move(a.x + 60, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + 70, a.y + a.height / 2 + 6, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await expect(page.getByTestId('lib-ghost-count')).toHaveText('2')
  await expect(page.getByTestId('lib-ghost-hint')).toHaveText('移至「场景」')
  await page.mouse.up()
  expect(await libCount(page, 's:场景')).toBe('4')
  expect(await libCount(page, 's:∅')).toBe('0')
  await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => libCount(page, 's:∅')).toBe('2')
  expect(await libCount(page, 's:场景')).toBe('2')
})

test('作品改名撞上已有的 = 合并；删目录只删这一层（子目录上移）；都能 toast 撤销', async ({ page }) => {
  await page.getByTestId('page-library').click()
  await libNode(page, 'c:孤独摇滚').dblclick()
  await page.getByTestId('lib-rename-input').fill('孤独摇滚！')
  await page.getByTestId('lib-rename-input').press('Enter')
  await expect(libNode(page, 'c:孤独摇滚')).toHaveCount(0)
  expect(await libCount(page, 'c:孤独摇滚！')).toBe('2')
  await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
  await expect(libNode(page, 'c:孤独摇滚')).toHaveCount(1)
  await libNode(page, 's:表情').click({ button: 'right' })
  await page.getByTestId('lib-node-delete').click()
  await page.getByTestId('confirm-ok').click()
  await expect(page.getByTestId('lib-title')).toHaveText('根目录')
  expect(await libCount(page, 's:笑')).toBe('3')
  await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
  await expect(libNode(page, 's:笑')).toHaveCount(0)
  expect(await libCount(page, 's:表情')).toBe('5')
})

const dRow = (page: Page, name: string) => page.locator(`[data-testid=discover-row][data-name="${name}"]`).first()
const dNode = (page: Page, path: string) => page.locator(`[data-testid=discover-node][data-node="${path}"]`)

test('发现页点一行 = 复制、+ 进购物车、存为区块模板（未命名、选目录）、存完马上算用过，toast 撤销', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-empty').waitFor()
  await dNode(page, '外观/头发').click()
  await dNode(page, '外观/头发/发型').click()
  await expect(dNode(page, '外观/头发/发型')).toHaveAttribute('data-selected', '')
  await expect(dRow(page, 'twintails')).toHaveAttribute('data-used', '')
  await expect(dRow(page, 'two side up')).not.toHaveAttribute('data-used', '')
  await dRow(page, 'two side up').click()
  await expect(dRow(page, 'two side up').getByTestId('discover-copied')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('two side up')
  await dRow(page, 'two side up').getByTestId('discover-plus').click()
  await dRow(page, 'one side up').getByTestId('discover-plus').click()
  await expect(page.getByTestId('discover-cart-preview')).toHaveText('two side up, one side up')
  await page.getByTestId('discover-cart-save').click()
  await expect(page.getByTestId('discover-save-name')).toHaveValue('未命名')
  await page.getByTestId('template-edit-folder').click()
  await page.locator('[data-testid=template-edit-folder-option][data-path="构图"]').click()
  await page.getByTestId('discover-save-ok').click()
  await expect(dRow(page, 'two side up')).toHaveAttribute('data-used', '')
  await expect(page.locator('[data-sonner-toast]').last()).toContainText('模板库 › 构图')
  await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
  await expect(dRow(page, 'two side up')).not.toHaveAttribute('data-used', '')
})

test('搜索定位到两处之一，那一行一直亮着；‹ › 在几处之间跳；点别处才消失', async ({ page }) => {
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-search').fill('white shirt')
  await expect(page.locator('[data-testid=discover-search-hit][data-name="white shirt"]')).toContainText('2 处')
  await page.getByTestId('discover-search').press('Enter')
  await expect(dNode(page, '外观/服装/按类型/上衣外套/@上衣')).toHaveAttribute('data-selected', '')
  await expect(page.locator('[data-located]')).toHaveAttribute('data-name', 'white shirt')
  await page.getByTestId('discover-locate-next').click()
  await expect(dNode(page, '外观/服装/按部位/上身/@上衣')).toHaveAttribute('data-selected', '')
  await expect(page.locator('[data-located]')).toHaveCount(1)
  await dNode(page, '外观/服装/按类型/上衣外套/@上衣').click()
  await expect(page.getByTestId('discover-locate-pos')).toHaveText('1/2')
  await page.waitForTimeout(800)
  await expect(page.locator('[data-located]')).toHaveCount(1)
  await page.getByTestId('discover-title').click()
  await expect(page.locator('[data-located]')).toHaveCount(0)
  await expect(page.getByTestId('discover-locate')).toHaveCount(0)
})

test('定位已用标签时暂时显示，清除定位后恢复只看没用过', async ({ page }) => {
  await page.getByTestId('page-discover').click()
  await dNode(page, '外观/头发').click()
  await page.getByTestId('discover-unused').click()
  const search = page.getByTestId('discover-search')
  await search.fill('twintails')
  await page.locator('[data-testid=discover-search-hit][data-name="twintails"]').click()
  await expect(dRow(page, 'twintails')).toHaveAttribute('data-located', '')
  await expect(page.getByTestId('discover-unused')).not.toBeChecked()
  await page.getByTestId('discover-locate-clear').click()
  await expect(page.getByTestId('discover-unused')).toBeChecked()
  await expect(dRow(page, 'twintails')).toHaveCount(0)
})

const listTags = (page: Page, title: string) =>
  page.evaluate(async (t) => {
    const all = JSON.parse((await window.__peImport('/src/store/storage.ts')).safeStorage.getItem('pe:lists') ?? '{"state":{"lists":[]}}').state.lists as { nodes: { title: string; tags: string[]; children: never[] }[] }[]
    let found: string[] | null = null
    const walk = (ns: { title: string; tags: string[]; children: never[] }[]) => ns.forEach((n) => (n.title === t && !found ? (found = n.tags) : walk(n.children)))
    all.forEach((l) => walk(l.nodes))
    return found as string[] | null
  }, title)

test('内置 list 里 Ctrl+A 全选 → 右键「放进 list…」→ 弹窗选节点、已经在里面的跳过 → toast 撤销', async ({ page }) => {
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  await page.getByTestId('page-discover').click()
  await dNode(page, '外观/头发').click()
  await dNode(page, '外观/头发/发型').click()
  await dNode(page, '外观/头发/发型/@扎发').click()
  await dRow(page, 'twintails').waitFor()
  await page.getByTestId('discover-title').click()
  await page.keyboard.press('Control+a')
  await expect(page.getByTestId('discover-selected')).toContainText('已选 48 个')
  await dRow(page, 'ponytail').click({ button: 'right' })
  await page.getByTestId('discover-sel-put').click()
  await expect(page.getByTestId('discover-put-tag')).toHaveCount(48)
  await page.getByTestId('discover-put-search').fill('樱花')
  await expect(page.locator('[data-testid=discover-put-node][data-on]')).toHaveAttribute('data-path', '场景 / 樱花')
  await expect(page.getByTestId('discover-put-summary')).toContainText('加 48 个')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('discover-put')).toHaveCount(0)
  await expect(page.locator('[data-sonner-toast]').last()).toContainText('已加入「樱花场景 › 场景 / 樱花」· 48 个')
  expect((await listTags(page, '樱花'))!.length).toBe(6 + 48)
  await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
  await expect.poll(async () => (await listTags(page, '樱花'))!.length).toBe(6)
})

test('自建 list 卡片 + 添加 tag、悬停 × 移出、T 切文本改写（别名合进正式写法）、Ctrl+Z 一步步撤回；未识别排最后', async ({ page }) => {
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-list').click()
  await page.getByTestId('discover-list-item').first().click()
  await page.locator('[data-testid=discover-node][data-title="表情"]').click()
  await expect(dRow(page, 'smiling')).toHaveCount(0)
  await expect(page.locator('[data-testid=discover-row]').last()).toHaveAttribute('data-name', 'gentle smile')
  await page.getByTestId('discover-add-input').fill('grin')
  await page.getByTestId('discover-add-input').press('Shift+Enter')
  await expect.poll(async () => (await listTags(page, '表情'))!.includes('grin')).toBe(true)
  await dRow(page, 'blush').hover()
  await dRow(page, 'blush').getByTestId('discover-row-remove').click()
  await expect(dRow(page, 'blush')).toHaveCount(0)
  await page.getByTestId('discover-text-toggle').click()
  await page.getByTestId('discover-text').fill('smile, light_smile, 1.1::grin::, smiling')
  await page.getByTestId('discover-text').press('Control+Enter')
  await expect.poll(() => listTags(page, '表情')).toEqual(['smile', 'light smile', 'grin'])
  await page.getByTestId('discover-title').click()
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await listTags(page, '表情'))!.includes('closed eyes')).toBe(true)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await listTags(page, '表情'))!.includes('blush')).toBe(true)
  await page.keyboard.press('Control+z')
  await expect.poll(async () => (await listTags(page, '表情'))!.includes('grin')).toBe(false)
  await page.keyboard.press('Control+Shift+z')
  await expect.poll(async () => (await listTags(page, '表情'))!.includes('grin')).toBe(true)
})

test('tag 面板的释义——首屏不取释义包、鼠标移到 chip 上就取；在头部下面，英文折着点开才取（再开不再取）；释义里的 tag 跟显示语言', async ({ page }) => {
  const wiki: string[] = []
  await page.route('https://danbooru.donmai.us/wiki_pages/**', (r) => {
    wiki.push(r.request().url())
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ body: 'Small flowers of the cherry tree.\r\n\r\nNot to be confused with [[plum blossoms]].', is_deleted: false }) })
  })
  const packs: string[] = []
  page.on('request', (r) => /\/(wiki|tree)\.json\.gz/.test(r.url()) && !r.url().includes('?') && packs.push(r.url()))
  await page.reload()
  await page.waitForLoadState('networkidle')
  expect(packs, '首屏不取释义包').toEqual([])
  await chip(page, 'cherry blossoms').first().hover()
  if (!process.env.PREVIEW) await expect.poll(() => packs.filter((u) => u.includes('/wiki.')).length).toBe(1)
  await chip(page, 'cherry blossoms').first().click()
  const gloss = inspector(page).getByTestId('gloss')
  await expect(gloss.getByTestId('gloss-zh')).toContainText('樱花，粉色小花')
  if (!process.env.PREVIEW) expect(packs.filter((u) => u.includes('/wiki.'))).toHaveLength(1)
  const y = async (l: Locator) => (await l.boundingBox())!.y
  expect(await y(inspector(page).getByTestId('inspector-source'))).toBeLessThan(await y(gloss))
  expect(await y(gloss)).toBeLessThan(await y(inspector(page).getByTestId('inspector-weight')))
  await expect(gloss.getByTestId('gloss-wiki')).toHaveCount(0)
  expect(wiki).toEqual([])
  await gloss.getByTestId('gloss-en-toggle').click()
  await expect(gloss.getByTestId('gloss-wiki')).toHaveAttribute('data-state', 'ok')
  await expect(gloss.getByTestId('gloss-wiki')).toContainText('Not to be confused with plum blossoms')
  await gloss.getByTestId('gloss-en-toggle').click()
  await expect(gloss.getByTestId('gloss-wiki')).toHaveCount(0)
  await gloss.getByTestId('gloss-en-toggle').click()
  await expect(gloss.getByTestId('gloss-wiki')).toHaveAttribute('data-state', 'ok')
  expect(wiki).toHaveLength(1)
  const tag = gloss.locator('.gloss-tag').first()
  const text = async () => (await tag.evaluate((el) => (el as HTMLElement).innerText)).replace(/\s/g, '')
  expect(await text()).toBe('plumblossoms梅花')
  await pickLang(page, 'zh-en')
  expect(await text()).toBe('梅花plumblossoms')
  await pickLang(page, 'zh')
  expect(await text()).toBe('梅花')
  await pickLang(page, 'en')
  expect(await text()).toBe('plumblossoms')
})

test('别名 / 改了名的旧写法用正式写法的释义，组合词照发现页；没中文释义的只留「英文原文」一行；NAI 自己的词、未识别、年份、画师空着', async ({ page }) => {
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  const gloss = inspector(page).getByTestId('gloss')
  const pick = async (text: string) => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await chip(page, text).first().click()
    await expect(inspector(page).getByTestId('inspector-literal')).toContainText(text)
  }
  await pick('smiling')
  await expect(gloss.locator('xpath=..')).toHaveAttribute('data-name', 'smile')
  await expect(gloss.getByTestId('gloss-zh')).toContainText('嘴角上扬')
  await pick('hair blowing')
  await expect(gloss.locator('xpath=..')).toHaveAttribute('data-name', 'floating hair')
  await pick('white capelet')
  await expect(gloss.locator('[data-compound]')).toContainText('white + capelet')
  await pick('frieren')
  await expect(gloss).toHaveCount(1)
  await expect(gloss.getByTestId('gloss-zh')).toHaveCount(0)
  await expect(gloss.getByTestId('gloss-en-toggle')).toBeVisible()
  for (const t of ['very aesthetic', 'missing fingers', '2024', 'mika pikazo']) {
    await pick(t)
    await expect(gloss, t).toHaveCount(0)
  }
})

const gachaPool = (page: Page, name: string) => page.getByTestId('gacha-pool').filter({ has: page.getByTestId('gacha-pool-name').getByText(name, { exact: true }) })
const gachaTags = (page: Page, name: string) => gachaPool(page, name).getByTestId('gacha-draw').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tagKey!.split('|')[1]))
const gachaTemplate = async (page: Page, id: string) => {
  await page.goto('/#/gacha')
  await page.locator(`[data-testid=gacha-template][data-tpl="${id}"]`).click()
  await expect(page.getByTestId('gacha-center')).toHaveAttribute('data-tpl', id)
}

test('抽卡页——场景模板抽好了；Space 抽一组、锁住的不动；选中 tag 按 R 只换它；右键「本次移除」', async ({ page }) => {
  await gachaTemplate(page, 'tpl:scene')
  await expect(page.getByTestId('gacha-pool')).toHaveCount(4)
  await expect(gachaPool(page, '地点').getByTestId('gacha-draw')).toHaveCount(1)
  await gachaPool(page, '地点').getByTestId('gacha-draw').first().click()
  await page.keyboard.press('l')
  await expect(gachaPool(page, '地点').getByTestId('gacha-draw').first()).toHaveAttribute('data-locked', '')
  const kept = (await gachaTags(page, '地点'))[0]
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Space')
  expect((await gachaTags(page, '地点'))[0]).toBe(kept)
  const camera = await gachaTags(page, '构图镜头')
  const light = (await gachaTags(page, '光'))[0]
  await gachaPool(page, '光').getByTestId('gacha-draw').first().click()
  let changed = false
  for (let i = 0; i < 5 && !changed; i++) {
    await page.keyboard.press('r')
    changed = (await gachaTags(page, '光'))[0] !== light
  }
  expect(changed).toBe(true)
  expect(await gachaTags(page, '构图镜头')).toEqual(camera)
  const victim = (await gachaTags(page, '光'))[0]
  await gachaPool(page, '光').getByTestId('gacha-draw').first().click({ button: 'right' })
  await expect(page.getByTestId('gacha-menu-exclude')).toHaveCount(0)
  await page.getByTestId('gacha-menu-drop').click()
  expect(await gachaTags(page, '光')).not.toContain(victim)
})

test('抽卡页导出——插入到当前 tab（每个池子一块接在正面最后）；在新 tab 中打开，一个池子一个区块', async ({ page }) => {
  await gachaTemplate(page, 'tpl:scene')
  for (const p of ['天气时间', '构图镜头']) {
    await gachaPool(page, p).getByTestId('gacha-tune-toggle').click()
    await gachaPool(page, p).getByTestId('gacha-tune-count-min').getByLabel('最少加一').click()
  }
  const light = await gachaTags(page, '光')
  await page.getByTestId('gacha-insert').click()
  await expect(page.getByTestId('section').first()).toBeVisible()
  const names = await sectionNames(page, 'base.prompt')
  expect(names.slice(-4)).toEqual(['地点', '天气时间', '光', '构图镜头'])
  expect(await chipTexts(section(page, '光'))).toEqual(light)
  await page.goto('/#/gacha')
  await page.getByTestId('gacha-open').click()
  await expect(page.getByTestId('section').first()).toBeVisible()
  expect(await sectionNames(page, 'base.prompt')).toEqual(['地点', '天气时间', '光', '构图镜头'])
  expect(await sectionNames(page, 'base.uc')).toEqual([])
})

test('角色模板——一个角色一张小卡（角色 + 作品），人数块跟着性别；抽 2 个在新 tab 中打开：两个角色框，正面第一块是人数', async ({ page }) => {
  await page.goto('/#/gacha')
  const cards = page.getByTestId('gacha-char')
  await expect(cards.first()).toBeVisible({ timeout: 15000 })
  await expect(cards).toHaveCount(1)
  await expect(cards.first().locator('.chip')).toHaveCount(2)
  await page.getByTestId('gacha-tune-toggle').click()
  await page.getByTestId('gacha-tune-count-min').getByLabel('最少加一').click()
  await expect(cards).toHaveCount(2)
  const gs = await cards.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.g))
  await expect(page.getByTestId('gacha-count-chip')).toHaveCount(new Set(gs).size)
  await page.getByTestId('gacha-open').click()
  await expect(page.getByTestId('character').first()).toBeVisible()
  await expect(page.getByTestId('character')).toHaveCount(2)
  expect((await sectionNames(page, 'base.prompt'))[0]).toBe('人数')
})

test('停在「场景」模板上刷新，分类还没载入时也不白屏', async ({ page }) => {
  const errs: string[] = []
  page.on('pageerror', (e) => errs.push(String(e)))
  await gachaTemplate(page, 'tpl:scene')
  await page.reload()
  await expect(page.getByTestId('gacha-pool').first()).toBeVisible({ timeout: 15000 })
  await expect(page.getByTestId('gacha-title')).toHaveText('场景')
  expect(errs).toEqual([])
})

test('画师模板——名单晚到时先空着（Space 也不记成抽过了），到了自动抽上；画师库 ≥1000；存档不存画师名单', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  await page.route(/artists\/list\.json\.gz$/, async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/#/gacha')
  await page.evaluate(async () => {
    const store = (await window.__peImport('/src/store/storage.ts')).safeStorage
    const g = JSON.parse(store.getItem('pe:gacha') ?? '{"state":{},"version":5}')
    g.state.activeTemplate = 'tpl:artist'
    store.setItem('pe:gacha', JSON.stringify(g))
  })
  await page.reload()
  await expect(page.getByTestId('gacha-title')).toHaveText('画师')
  await page.keyboard.press('Space')
  await expect(gachaPool(page, '画师').getByTestId('gacha-draw')).toHaveCount(0)
  release()
  await expect(gachaPool(page, '画师').getByTestId('gacha-draw')).toHaveCount(3)
  await expect(gachaPool(page, '画师').getByTestId('gacha-pool-source')).toContainText('画师库 · 代表作人气前 1000 · 1,000 位')
  await gachaPool(page, '画师').getByTestId('gacha-tune-toggle').click()
  await gachaPool(page, '画师').getByTestId('gacha-tune-count-min').getByLabel('最少加一').click()
  const saved = await page.evaluate(async () => (await window.__peImport('/src/store/storage.ts')).safeStorage.getItem('pe:gacha') ?? '')
  expect(saved).toContain('"tpl:artist":{"tpl-artist":{"count":[4,4]}}')
  expect(saved).not.toContain('"dairi"')
})

test('抽法——卡上拖滑条（0.5 → 1，灯黄跟着填），← → 一格 0.25；「默认为 0.5 · 恢复」', async ({ page }) => {
  await gachaTemplate(page, 'tpl:scene')
  const card = gachaPool(page, '地点')
  await card.getByTestId('gacha-tune-toggle').click()
  const input = card.getByTestId('gacha-tune-pop')
  await expect(input).toHaveValue('0.5')
  for (const [typed, expected] of [['0.3', '0.3'], ['-0.5', '−0.5'], ['5', '1']]) {
    await input.fill(typed)
    await input.press('Enter')
    await expect(input).toHaveValue(expected)
  }
  await input.focus()
  await input.press('ArrowDown')
  await expect(input).toHaveValue('0.75')
  await input.press('ArrowUp')
  await expect(input).toHaveValue('1')
  await card.getByTestId('gacha-tune-pop-reset-btn').click()
  await expect(input).toHaveValue('0.5')
  const thumb = card.getByTestId('gacha-tune-pop-slider').getByRole('slider')
  const box = (await card.getByTestId('gacha-tune-pop-slider').boundingBox())!
  const t = (await thumb.boundingBox())!
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.9, t.y + t.height / 2, { steps: 6 })
  await page.mouse.move(box.x + box.width + 30, t.y + t.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(input).toHaveValue('1')
  await expect(card.getByTestId('gacha-tune-pop-slider-fill')).toHaveAttribute('style', /left: 50%; width: 50%/)
  await expect(card.getByTestId('gacha-tune-pop-reset')).toContainText('默认为 0.5')
  await thumb.focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(input).toHaveValue('0.5')
  await expect(card.getByTestId('gacha-tune-pop-reset')).not.toHaveAttribute('data-on', '')
  await input.fill('0')
  await input.press('Enter')
  await card.getByTestId('gacha-tune-pop-reset-btn').click()
  await expect(input).toHaveValue('0.5')
})

test('角色卡头——没起名的角色写进 frieren 就出「芙莉莲　葬送的芙莉莲」，打名字覆盖、清空回来；左栏同样是灰字', async ({ page }) => {
  await page.getByTestId('add-character').click()
  await page.getByTestId('add-character-female').click()
  const card = page.getByTestId('character').nth(3)
  const name = card.getByTestId('character-name')
  await expect(name).toHaveAttribute('placeholder', '角色 4')
  await expect(card.getByTestId('character-work-label')).toHaveCount(0)
  const input = card.getByTestId('tag-input').first()
  await input.click()
  await input.pressSequentially('frieren')
  await page.waitForTimeout(300)
  await input.press('Enter')
  await expect(chip(card, 'frieren')).toHaveCount(1)
  await expect(name).toHaveValue('')
  await expect(name).toHaveAttribute('placeholder', '芙莉莲')
  await expect(name).toHaveAttribute('data-derived', '')
  await expect(card.getByTestId('character-work-label')).toHaveText('葬送的芙莉莲')
  await name.click()
  await page.keyboard.type('师父')
  await expect(name).toHaveValue('师父')
  await expect(name).not.toHaveAttribute('data-derived', '')
  await expect(card.getByTestId('character-work-label')).toHaveText('葬送的芙莉莲')
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await expect(name).toHaveAttribute('placeholder', '芙莉莲')
  await page.keyboard.press('Escape')
  const head = (await card.locator('.char-head').boundingBox())!
  await page.mouse.click(head.x + head.width - 140, head.y + head.height / 2)
  await expect(page.getByTestId('character-inspector-name')).toHaveAttribute('placeholder', '芙莉莲')
  await expect(page.getByTestId('character-work-value')).toHaveText('葬送的芙莉莲')
})

const importDialog = (page: Page) => page.getByTestId('import-dialog')
const intake = (page: Page) => page.getByTestId('image-intake')
async function pickImportPrompt(page: Page) {
  await expect(intake(page)).toBeVisible()
  await page.getByTestId('intake-import').click()
}
const toastText = (page: Page) => page.locator('[data-sonner-toast]').allInnerTexts().then((t) => t.join(' | '))
const clickStatusBar = (page: Page) => page.mouse.click(720, 890)
async function openParams(page: Page) {
  await page.getByTestId('params-button').waitFor()
  await page.waitForTimeout(100)
  if (await page.locator('[data-testid=params-panel][data-state=open]').count()) return
  await expect(page.getByTestId('params-panel')).toHaveCount(0)
  await page.getByTestId('params-button').click()
  await expect(page.locator('[data-testid=params-panel][data-state=open]')).toHaveCount(1)
}
async function closeParams(page: Page) {
  if (!(await page.locator('[data-testid=params-panel][data-state=open]').count())) return
  await page.getByTestId('params-button').click()
  await expect(page.getByTestId('params-panel')).toHaveCount(0)
}
async function copyNaiImage(page: Page) {
  const btn = page.getByTestId('copy-nai-image')
  await btn.click()
  await expect(btn).toHaveAttribute('data-done', '')
  await expect(btn).not.toHaveAttribute('data-done', '')
}
async function writeClipboard(page: Page, { image, text }: { image?: 'clip' | 'plain' | 'saved'; text?: string }) {
  await page.evaluate(
    async ({ image, text, png }) => {
      const items: Record<string, Blob> = {}
      if (image === 'clip') items['image/png'] = await (await navigator.clipboard.read())[0].getType('image/png')
      if (image === 'plain') items['image/png'] = new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' })
      if (image === 'saved') items['image/png'] = (window as unknown as { __saved: Blob }).__saved
      if (text) items['text/plain'] = new Blob([text], { type: 'text/plain' })
      await navigator.clipboard.write([new ClipboardItem(items)])
    },
    { image, text, png: PNG_1PX },
  )
}

test('Ctrl+V 粘贴 NAI「复制」的图 = 导入（先问用途，选「导入 prompt」）：焦点不在输入框、在 tag 输入框里都行；在别的页面导完跳回编辑器', async ({ page }) => {
  await copyNaiImage(page)
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  await expect(page.getByTestId('import-target')).toContainText('新 tab')
  await expect(importDialog(page)).toContainText('image.png')
  await page.keyboard.press('Escape')
  await expect(importDialog(page)).toHaveCount(0)
  const input = section(page, '场景').getByTestId('tag-input')
  await input.click()
  await page.keyboard.press(`${mod}+v`)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  await expect(input).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(importDialog(page)).toHaveCount(0)
  await page.getByTestId('page-gacha').click()
  await expect(page.getByTestId('gacha-pool').first()).toBeVisible()
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  await page.getByTestId('import-submit').click()
  await expect(importDialog(page)).toHaveCount(0)
  await expect(page.getByTestId('gacha-pool')).toHaveCount(0)
  await expect.poll(() => sectionNames(page, 'base.prompt')).toEqual(['导入'])
})

test('有文字就按文字粘贴（Word 那种文字 + 图也是）；截图（没元数据）问用途时「导入 prompt」置灰；一次复制几个图片文件读第一张', async ({ page }) => {
  await copyNaiImage(page)
  await writeClipboard(page, { image: 'clip', text: 'paper lantern, koi' })
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await page.waitForTimeout(500)
  await expect(importDialog(page)).toHaveCount(0)
  expect(await toastText(page)).not.toContain('读不到')
  const sec = section(page, '场景')
  const n = await sec.getByTestId('chip').count()
  await sec.getByTestId('tag-input').click()
  await page.keyboard.press(`${mod}+v`)
  await expect(sec.getByTestId('chip')).toHaveCount(n + 2)
  await expect(importDialog(page)).toHaveCount(0)
  await writeClipboard(page, { image: 'plain' })
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await expect(intake(page)).toBeVisible()
  const disabledImport = page.getByTestId('intake-import')
  await expect(disabledImport).toBeDisabled()
  await expect(disabledImport).toContainText('未读取到图片信息')
  await disabledImport.hover({ force: true })
  await expect(page.getByRole('tooltip')).toHaveText('请使用 NAI 下载的原图，或在 NAI 中点击「复制」')
  await disabledImport.click({ force: true })
  await page.getByTestId('intake-gallery').hover()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(page.getByTestId('intake-gallery')).toBeVisible()
  await expect(importDialog(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(intake(page)).toHaveCount(0)
  await copyNaiImage(page)
  await page.evaluate(async (png) => {
    const nai = await (await navigator.clipboard.read())[0].getType('image/png')
    const t = new DataTransfer()
    t.items.add(new File([nai], 'a.png', { type: 'image/png' }))
    t.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'b.png', { type: 'image/png' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: t, bubbles: true, cancelable: true }))
  }, PNG_1PX)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  await expect(importDialog(page)).toContainText('a.png')
  await expect.poll(() => toastText(page)).toContain('一次只能处理一张图片，已读取第一张')
})

test('toast 跟应用主题走，不跟系统（默认深色、headless 系统是浅色）；切主题跟着变', async ({ page }) => {
  await writeClipboard(page, { image: 'plain' })
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await page.getByTestId('intake-gallery').click()
  await expect.poll(() => toastText(page)).toContain('已导入 1 张图片')
  const toaster = page.locator('[data-sonner-toaster]')
  await expect(toaster).toHaveAttribute('data-sonner-theme', 'dark')
  await page.getByTestId('theme-toggle').click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await expect(toaster).toHaveAttribute('data-sonner-theme', 'light')
})

test('弹窗开着时 Ctrl+V 归弹窗：模板编辑 = 配图，Ctrl+K 不导入；导入弹窗开着再粘一张 = 换成新的，截图只弹「读不到」', async ({ page }) => {
  await openParams(page)
  await page.getByTestId('set-seed').fill('777')
  await page.getByTestId('set-seed').press('Enter')
  await copyNaiImage(page)
  await page.evaluate(async () => {
    ;(window as unknown as { __saved: Blob }).__saved = await (await navigator.clipboard.read())[0].getType('image/png')
  })
  await openParams(page)
  await page.getByTestId('set-seed').fill('')
  await page.getByTestId('set-seed').press('Enter')
  await closeParams(page)
  await copyNaiImage(page)

  await favRows(page).filter({ hasText: '通用负面' }).click({ button: 'right' })
  await page.getByTestId('template-menu-edit').click()
  await expect(page.getByTestId('template-edit-name')).toBeFocused()
  await page.keyboard.press(`${mod}+v`)
  await expect(page.getByTestId('template-edit-image').locator('img')).toBeVisible()
  await expect(page.getByTestId('template-edit-name')).toHaveValue('通用负面')
  await expect(importDialog(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.getByTestId('confirm-discard').click()
  await expect(page.getByTestId('template-edit')).toHaveCount(0)

  await clickSectionBlank(page, '场景')
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByTestId('template-palette-input')).toBeFocused()
  await page.keyboard.press(`${mod}+v`)
  await page.waitForTimeout(500)
  await expect(importDialog(page)).toHaveCount(0)
  await expect(page.getByTestId('template-palette-input')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)

  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  await expect(page.getByTestId('import-item-seed')).toHaveCount(0)
  await writeClipboard(page, { image: 'saved' })
  await page.keyboard.press(`${mod}+v`)
  await expect(page.getByTestId('import-item-seed')).toHaveCount(1)
  await expect(importDialog(page)).toContainText('777')
  await writeClipboard(page, { image: 'plain' })
  await page.keyboard.press(`${mod}+v`)
  await expect.poll(() => toastText(page)).toContain('未读取到图片信息')
  await expect(importDialog(page)).toBeVisible()
  await expect(page.getByTestId('import-item-seed')).toHaveCount(1)
})

test('改了名的旧写法 chip 上不标；选中后 tag 面板有「正式写法 floating hair [换成正式写法]」，换完权重不变、Ctrl+Z 撤回；旧写法在 NAI 里更常见的（ear biting）没有', async ({ page }) => {
  await page.route('https://danbooru.donmai.us/**', (r) => r.fulfill({ status: 404, body: '{}' }))
  const hint = inspector(page).getByTestId('alias-hint')
  const pick = async (text: string) => {
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await chip(page, text).first().click()
    await expect(inspector(page).getByTestId('inspector-literal')).toContainText(text)
  }
  await expect(chip(page, 'hair blowing').locator('.chip-alias')).not.toHaveAttribute('data-on', '')
  await expect(chip(page, 'smiling').locator('.chip-alias')).toHaveAttribute('data-on', '')
  await pick('hair blowing')
  await expect(hint).toContainText('正式写法 floating hair')
  await expect(inspector(page).getByTestId('inspector-source')).toHaveText('官方')
  await expect(page.locator('[data-testid=recs-swap][data-on]')).toHaveCount(0)
  await page.getByTestId('cleanup-button').click()
  await expect(page.getByTestId('fix-aliases')).toContainText(/2$/)
  const cb = (await page.getByTestId('cleanup-button').boundingBox())!
  await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2)
  await expect(page.getByTestId('cleanup-menu')).toHaveCount(0)
  await inspector(page).getByTestId('weight-preset').filter({ hasText: /^1\.2$/ }).click()
  await hint.getByTestId('alias-replace').click()
  await expect(chip(page, 'floating hair').getByTestId('chip-weight')).toHaveText('1.2')
  await expect(chip(page, 'hair blowing')).toHaveCount(0)
  await expect(page.getByTestId('swap-hint')).not.toHaveAttribute('data-on', '')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+z')
  await expect(chip(page, 'hair blowing')).toHaveCount(1)
  const input = section(page, '场景').getByTestId('tag-input')
  await input.click()
  await input.fill('ear biting')
  await input.press('Shift+Enter')
  await page.keyboard.press('Escape')
  await pick('ear biting')
  await expect(inspector(page).getByTestId('gloss')).toHaveCount(1)
  await expect(page.getByTestId('swap-hint')).not.toHaveAttribute('data-on', '')
})

async function openAiMore(page: Page) {
  if (!(await page.getByTestId('ai-chat').isVisible())) {
    if ((await page.getByTestId('rail-ai').getAttribute('aria-pressed')) === 'true') await page.evaluate(async () => (await window.__peImport('/src/store/ui.ts')).useUi.getState().blur())
    else await page.getByTestId('rail-ai').click()
    await expect(page.getByTestId('ai-chat')).toBeVisible()
  }
  await page.getByTestId('ai-chat-more').click()
}
const aiDialog = (page: Page) => page.getByTestId('ai-import')
/** Windows clipboard reads use CRLF, so normalize line endings before matching the JSON block. */
async function copyForAi(page: Page) {
  let text: string
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    text = await page.evaluate(async () => {
      const t = await window.__peImport('/src/store/tabs.ts')
      const d = await window.__peImport('/src/lib/ai-doc.ts')
      const i = await window.__peImport('/src/store/ai-import.ts')
      return d.aiPromptText(t.getDocStore(t.useTabs.getState().activeId).getState().doc, i.aiOptions())
    })
  } else {
    await openAiMore(page)
    await page.getByTestId('ai-menu-copy').click()
    await expect(page.getByTestId('ai-chat-more')).toHaveClass(/text-lamp-text/)
    await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(0)
    text = await page.evaluate(() => navigator.clipboard.readText())
  }
  const doc = JSON.parse([...text.matchAll(/```json\r?\n([\s\S]*?)```/g)][1][1]) as { prompt: { id: string; name: string }[] }
  return { text, sceneId: doc.prompt.find((s) => s.name === '场景')!.id }
}
const aiReply = (o: object) => `改好了：\n\n\`\`\`json\n${JSON.stringify({ $schema: 'pe-doc-ai/1', ...o }, null, 2)}\n\`\`\`\n`
const writeText = (page: Page, t: string) => page.evaluate((t) => navigator.clipboard.writeText(t), t)

test('复制给 AI = 规则 + Schema + 文档；Ctrl+V 粘回答（空白处、tag 输入框里都行）开预览，tag 输入框不拆；普通 prompt 串照旧拆', async ({ page }) => {
  const { text, sceneId } = await copyForAi(page)
  expect(text).toContain('Partial edit (the default): write only the sections, characters and settings you change')
  expect(text).toContain('"$id":"pe-doc-ai/2"')
  await writeText(page, aiReply({ prompt: [{ id: sceneId, text: 'outdoors, sunset, ' }] }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await expect(aiDialog(page)).toBeVisible()
  await expect(aiDialog(page).getByTestId('ai-import-overview')).toContainText('场景：添加 sunset')
  await page.keyboard.press('Escape')
  await expect(aiDialog(page)).toHaveCount(0)
  const input = section(page, '主体').getByTestId('tag-input')
  const before = await chipTexts(section(page, '主体'))
  await input.click()
  await page.keyboard.press(`${mod}+v`)
  await expect(aiDialog(page)).toBeVisible()
  await expect(input).toHaveValue('')
  expect(await chipTexts(section(page, '主体'))).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(aiDialog(page)).toHaveCount(0)
  await writeText(page, 'rim lighting, dutch angle')
  await input.click()
  await page.keyboard.press(`${mod}+v`)
  await expect(chip(section(page, '主体'), 'dutch angle')).toHaveCount(1)
  await expect(aiDialog(page)).toHaveCount(0)
})

test('预览一处一个勾，不勾的不改（变淡、不算进「会改」）；应用一步撤销，toast 的撤销只撤这次', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  await writeText(page, aiReply({ prompt: [{ id: sceneId, text: 'outdoors, 1.3::cherry blossoms::, sunset, ' }], settings: { width: 1216, height: 832 } }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  const dlg = aiDialog(page)
  await expect(dlg.getByTestId('ai-change')).toHaveCount(2)
  await expect(dlg.getByTestId('ai-import-summary')).toContainText('将修改：正面 1 个区块 · 参数 1 项')
  await expect(dlg.locator('[data-mk=add], [data-mk=w]')).toHaveCount(2)
  const sizeRow = dlg.getByTestId('ai-change').filter({ hasText: '尺寸' })
  await sizeRow.getByTestId('ai-change-check').click()
  await expect(sizeRow.locator('.imp-dim')).toHaveAttribute('data-off', '')
  await expect(dlg.getByTestId('ai-import-summary')).toContainText('将修改：正面 1 个区块')
  await expect(dlg.getByTestId('ai-import-summary')).not.toContainText('参数')
  const before = await chipTexts(section(page, '场景'))
  await dlg.getByTestId('ai-import-apply').click()
  await expect(dlg).toHaveCount(0)
  await expect.poll(() => chipTexts(section(page, '场景'))).toEqual(['outdoors', 'cherry blossoms', 'cloud', 'sunset'])
  await openParams(page)
  await expect(page.getByTestId('set-width')).toHaveValue('832')
  await closeParams(page)
  await page.locator('[data-sonner-toast]').filter({ hasText: '已应用 AI 的 1 处修改' }).getByRole('button', { name: '撤销' }).click()
  await expect.poll(() => chipTexts(section(page, '场景'))).toEqual(before)
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await aiDialog(page).getByTestId('ai-import-apply').click()
  await expect.poll(() => chipTexts(section(page, '场景'))).toContain('sunset')
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+z`)
  await expect.poll(() => chipTexts(section(page, '场景'))).toEqual(before)
})

test('别的弹窗开着、在别的页面，粘回答不开预览；⋯「粘贴」读到的不是回答 → 等着粘 + 提示一句', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  const reply = aiReply({ prompt: [{ id: sceneId, text: 'outdoors, sunset, ' }] })
  await writeText(page, reply)
  await clickSectionBlank(page, '场景')
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByTestId('template-palette-input')).toBeFocused()
  await page.keyboard.press(`${mod}+v`)
  await page.waitForTimeout(400)
  await expect(aiDialog(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)
  await page.getByTestId('page-discover').click()
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await page.waitForTimeout(400)
  await expect(aiDialog(page)).toHaveCount(0)
  await page.getByTestId('page-editor').click()
  await writeText(page, '1girl, smile')
  await openAiMore(page)
  await page.getByTestId('ai-menu-paste').click()
  await expect(page.getByTestId('ai-paste')).toBeVisible()
  await expect(page.getByTestId('ai-paste-error')).toContainText('未找到 AI 的回答')
  await writeText(page, reply)
  await page.keyboard.press(`${mod}+v`)
  await expect(aiDialog(page)).toBeVisible()
  await expect(page.getByTestId('ai-paste')).toHaveCount(0)
})

test('把 .json 拖进窗口：提示层写「松开导入 AI 的回答」，松手开预览；不是回答的 .json 只弹 toast', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  const drop = async (name: string, text: string) => {
    const dt = await page.evaluateHandle(
      ({ name, text }) => {
        const t = new DataTransfer()
        t.items.add(new File([text], name, { type: 'application/json' }))
        return t
      },
      { name, text },
    )
    await page.dispatchEvent('main', 'dragenter', { dataTransfer: dt })
    await page.dispatchEvent('main', 'dragover', { dataTransfer: dt })
    await expect(page.getByTestId('drop-overlay')).toContainText('松开以导入 AI 的回答')
    await page.dispatchEvent('main', 'drop', { dataTransfer: dt })
  }
  await drop('回答.json', JSON.stringify({ $schema: 'pe-doc-ai/1', prompt: [{ id: sceneId, text: 'outdoors, sunset, ' }] }))
  await expect(aiDialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(aiDialog(page)).toHaveCount(0)
  await drop('合集.json', JSON.stringify({ $schema: 'pe-gacha/1', name: 'x', pools: [] }))
  await expect.poll(() => toastText(page)).toContain('「合集.json」不是 AI 的回答')
  await expect(aiDialog(page)).toHaveCount(0)
})

test('⋯ 点了只开菜单、不动剪贴板；「粘贴」直接出预览；「从文件导入…」选了文件出预览（在问 AI 标题条的 ⋯ 里）', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  const reply = aiReply({ prompt: [{ id: sceneId, text: 'outdoors, sunset, ' }] })
  await writeText(page, reply)
  await openAiMore(page)
  await expect(page.getByTestId('ai-menu-copy')).toBeVisible()
  // Windows clipboard reads use CRLF, so normalize line endings before matching the JSON block.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(reply)
  await page.getByTestId('ai-menu-paste').click()
  await expect(aiDialog(page)).toBeVisible()
  await expect(aiDialog(page).getByTestId('ai-import-overview')).toContainText('场景：添加 sunset')
  await page.keyboard.press('Escape')
  await expect(aiDialog(page)).toHaveCount(0)
  await openAiMore(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('ai-menu-upload').click()])
  await chooser.setFiles({ name: '回答.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ $schema: 'pe-doc-ai/1', prompt: [{ id: sceneId, text: 'outdoors, rain, ' }] })) })
  await expect(aiDialog(page)).toBeVisible()
  await expect(aiDialog(page).getByTestId('ai-import-overview')).toContainText('场景：添加 rain')
})

test('很长的 AI 回答（19 处、一行十几个 tag）在 964×800 的窗口里：弹窗不被撑宽，总结行省略号，「应用」看得见、点得到', async ({ page }) => {
  await page.setViewportSize({ width: 964, height: 800 })
  const { sceneId } = await copyForAi(page)
  const many = (stem: string, n: number) => Array.from({ length: n }, (_, i) => `${stem} ${i}`).join(', ')
  const prompt = [{ id: sceneId, text: 'outdoors, ' }, ...Array.from({ length: 9 }, (_, i) => ({ name: `新区块${i}`, text: many(i === 4 ? 'artist:painterxxxx' : 'long tag name', 16) }))]
  const uc = Array.from({ length: 9 }, (_, i) => ({ name: `负面${i}`, text: many('bad thing', 14) }))
  await writeText(page, aiReply({ prompt, uc }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  const dlg = aiDialog(page)
  await expect(dlg.getByTestId('ai-change')).toHaveCount(19)
  const box = (await dlg.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(760)
  expect(box.x + box.width).toBeLessThanOrEqual(964)
  expect(await dlg.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const lines = dlg.getByTestId('ai-import-overview').locator('> div.truncate')
  expect(await lines.evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBeGreaterThan(0)
  const apply = dlg.getByTestId('ai-import-apply')
  await expect(apply).toBeInViewport()
  const a = (await apply.boundingBox())!
  expect(a.x + a.width).toBeLessThanOrEqual(box.x + box.width)
  await apply.click()
  await expect(dlg).toHaveCount(0)
  await expect(section(page, '新区块8')).toHaveCount(1)
})

test('AI 回完整文档（"complete": true）：没写到的区块、角色列成「删除」、默认勾；应用后和回答一样，Ctrl+Z 一步回去', async ({ page }) => {
  const { text } = await copyForAi(page)
  type Raw = { id?: string; name: string; text?: string }
  const full = JSON.parse([...text.matchAll(/```json\r?\n([\s\S]*?)```/g)][1][1]) as { prompt: Raw[]; characters: Raw[] }
  await writeText(page, aiReply({ complete: true, prompt: [full.prompt[0], { name: '背景', text: 'rooftop, cityscape, ' }], characters: full.characters.filter((c) => c.name !== '菲伦') }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  const dlg = aiDialog(page)
  await expect(dlg.getByTestId('ai-change')).toHaveCount(5)
  await expect(dlg.getByTestId('ai-import-overview')).toContainText('删除区块「场景」')
  await expect(dlg.getByTestId('ai-import-overview')).toContainText('删除角色「菲伦」')
  await expect(dlg.getByTestId('ai-change-check').first()).toBeChecked()
  await dlg.getByTestId('ai-import-apply').click()
  await expect(dlg).toHaveCount(0)
  await expect(section(page, '场景')).toHaveCount(0)
  await expect(section(page, '背景')).toHaveCount(1)
  await expect(section(page, '通用负面')).toHaveCount(1)
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+z`)
  await expect(section(page, '场景')).toHaveCount(1)
  await expect(section(page, '背景')).toHaveCount(0)
})

test('设置页——NSFW 关着时 R18G 变淡、点不了但记着；打开「更多性别」后添加角色菜单多出伪娘，新角色头部写「伪娘」、导出 boy, otoko no ko', async ({ page }) => {
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await expect(page.getByTestId('set-r18g')).toBeDisabled()
  await page.getByTestId('set-nsfw').click()
  await page.getByTestId('set-r18g').click()
  await page.getByTestId('set-nsfw').click()
  await expect(page.getByTestId('set-r18g-row')).toHaveAttribute('data-off', '')
  await expect(page.getByTestId('set-r18g')).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('set-r18g')).toBeDisabled()
  await page.getByTestId('set-more-genders').click()
  await expect(page.getByTestId('gender-preset')).toHaveCount(5)
  await page.getByTestId('page-editor').click()
  await expect(page.getByTestId('character').first()).toBeVisible()
  const n = await page.getByTestId('character').count()
  await page.getByTestId('add-character').click()
  await expect(page.getByTestId('add-character-ext-扶她')).toHaveCount(0)
  await page.getByTestId('add-character-ext-伪娘').click()
  await expect(page.getByTestId('character')).toHaveCount(n + 1)
  await expect(page.getByTestId('character').last().getByTestId('gender-name')).toHaveText('伪娘')
  await expect(page.getByTestId('export-char').last().getByTestId('export-gender')).toHaveText(['boy', 'otoko no ko'])
})

test('头部菜单把修塔尔克换成男体化；关掉「更多性别」后角色照旧、菜单里只剩女 / 男 / 其他 + 它自己（勾着）', async ({ page }) => {
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-more-genders').click()
  await page.getByTestId('page-editor').click()
  const stark = page.locator('[data-testid=character][data-g=male]').first()
  await stark.getByTestId('character-gender').click()
  await page.getByTestId('gender-ext-男体化').click()
  await expect(stark.getByTestId('gender-name')).toHaveText('男体化')
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-more-genders').click()
  await page.getByTestId('page-editor').click()
  await expect(stark.getByTestId('gender-name')).toHaveText('男体化')
  await stark.getByTestId('character-gender').click()
  await expect(page.locator('[role=menuitemradio]')).toHaveCount(4)
  await expect(page.getByTestId('gender-ext-男体化')).toHaveAttribute('aria-checked', 'true')
  await page.getByTestId('gender-male').click()
  await expect(stark.getByTestId('gender-name')).toHaveCount(0)
})

test('设置页「新文档的默认设置」改成 Curated · 1024×1024 · 28 步 → 新建空白用这套、开着的文档不变；恢复 V5 默认后新建的回到 V5', async ({ page }) => {
  const settingsOf = () =>
    page.evaluate(async () => {
      await new Promise((r) => setTimeout(r, 400))
      const store = (await window.__peImport('/src/store/storage.ts')).safeStorage
      const { activeId } = JSON.parse(store.getItem('pe:tabs')!).state
      return JSON.parse(store.getItem(`pe:doc:${activeId}`)!).settings
    })
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-defaults').click()
  const defs = page.getByTestId('doc-defaults')
  await expect(defs.getByTestId('doc-defaults-reset')).toBeDisabled()
  await defs.getByTestId('set-model').click()
  await page.getByRole('option', { name: 'V5 Curated', exact: true }).click()
  await defs.getByTestId('set-shape-Square').click()
  const steps = defs.getByTestId('set-steps').locator('input')
  await steps.fill('28')
  await steps.press('Enter')
  await expect(defs.getByTestId('doc-defaults-reset')).toBeEnabled()
  await page.getByTestId('page-editor').click()
  expect((await settingsOf()).model).toBe('v5-full')
  await page.getByTestId('new-tab').click()
  await newDoc(page)
  const s = await settingsOf()
  expect([s.model, s.gen.width, s.gen.height, s.gen.steps, s.gen.seed]).toEqual(['v5-curated', 1024, 1024, 28, null])
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-defaults').click()
  await defs.getByTestId('doc-defaults-reset').click()
  await expect(defs.getByTestId('set-model')).toHaveText('V5 Full')
  await page.getByTestId('page-editor').click()
  await page.getByTestId('new-tab').click()
  await newDoc(page)
  expect((await settingsOf()).gen.steps).toBe(23)
})

test('「显示 NSFW 内容」开着时导出栏设置页有 NSFW 开关；打开后正面最前面 nsfw（复制时包含）、负面不再有 nsfw，Ctrl+Z 一步撤回', async ({ page }) => {
  await openParams(page)
  await expect(page.getByTestId('settings-preset')).toBeVisible()
  await expect(page.getByTestId('doc-nsfw-row')).not.toHaveAttribute('data-open', '')
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-nsfw').click()
  await page.getByTestId('page-editor').click()
  await openParams(page)
  await expect(page.getByTestId('doc-nsfw')).toHaveAttribute('aria-checked', 'false')
  const uc = page.getByTestId('export-base.uc').getByTestId('export-text')
  await closeParams(page)
  await expect(uc).toHaveText(/^nsfw, lowres/)
  await openParams(page)
  await page.getByTestId('doc-nsfw').click()
  await closeParams(page)
  await expect(page.getByTestId('export-base.prompt').getByTestId('export-nsfw')).toHaveText('nsfw')
  await expect(uc).toHaveText(/^lowres/)
  expect(await ownText(page)).toMatch(/^nsfw, 2girls/)
  await page.mouse.click(720, 890)
  await page.keyboard.press(`${mod}+z`)
  await expect(page.getByTestId('export-base.prompt').getByTestId('export-nsfw')).toHaveCount(0)
  await expect(uc).toHaveText(/^nsfw, lowres/)
})

async function dragRandomRow(page: Page, kind: 'char' | 'artist' | 'tag', to: { x: number; y: number }) {
  const row = page.locator(`[data-testid=random-row][data-kind=${kind}]`)
  if (!(await row.count())) await page.locator('[data-testid=lib-folder][data-folder=random]').click()
  const b = (await row.boundingBox())!
  await page.mouse.move(b.x + 50, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + 70, b.y + 20, { steps: 4 })
  await page.mouse.move(to.x, to.y, { steps: 14 })
  await page.mouse.up()
}
const randomSection = (page: Page) => page.getByTestId('section').filter({ has: page.getByTestId('random-head') })

test('拖左栏的「画师随机」进正面 = 插入一个随机区块，已经抽好 3 位；重抽变了，Ctrl+Z 回到上一次；R 只在选中随机区块时重抽', async ({ page }) => {
  const subj = (await section(page, '主体').boundingBox())!
  await dragRandomRow(page, 'artist', { x: subj.x + 220, y: subj.y + subj.height - 8 })
  const sec = randomSection(page)
  await expect(sec).toHaveCount(1)
  await expect(sec.getByTestId('chip')).toHaveCount(3)
  await expect(sec.getByTestId('random-source')).toHaveText('画师库 · 代表作人气前 1000 · 1,000 位')
  await expect(sec.getByTestId('tag-input')).toHaveCount(0)
  expect((await sectionNames(page, 'base.prompt'))[1]).toBe('画师')
  await clickSectionBlank(page, '场景')
  const first = await chipTexts(sec)
  await page.keyboard.press('r')
  expect(await chipTexts(sec)).toEqual(first)
  await sec.locator('.section-head').click({ position: { x: 160, y: 8 } })
  await expect(page.getByTestId('random-inspector')).toBeVisible()
  let now = first
  for (let i = 0; i < 3 && now.join() === first.join(); i++) {
    await page.keyboard.press('r')
    now = await chipTexts(sec)
  }
  expect(now).not.toEqual(first)
  await page.keyboard.press(`${mod}+z`)
  await expect.poll(() => chipTexts(sec)).not.toEqual(now)
})

test('「角色随机」= 新角色框加在最后，框头「随机角色 · 名字」，正面第一块是角色 tag + 作品 tag；重抽框头跟着换', async ({ page }) => {
  const n = await page.getByTestId('character').count()
  const sb = (await page.getByTestId('editor-scroll').boundingBox())!
  await dragRandomRow(page, 'char', { x: sb.x + sb.width / 2, y: sb.y + 300 })
  await expect(page.getByTestId('character')).toHaveCount(n + 1)
  const ch = page.getByTestId('character').last()
  await expect(ch.getByTestId('character-name')).toHaveAttribute('placeholder', /^随机角色 · .+/)
  const sec = ch.getByTestId('section').first()
  await expect(sec.getByTestId('random-source')).toHaveText('角色库全部 · 22,223')
  await sec.locator('.section-head').click({ position: { x: 160, y: 8 } })
  const names = new Set<string>()
  for (let i = 0; i < 4; i++) {
    await page.getByTestId('random-roll').click()
    names.add((await ch.getByTestId('character-name').getAttribute('placeholder'))!)
  }
  expect(names.size).toBeGreaterThan(1)
})

test('角色随机只抽 1 个，面板里选作品（搜索 ↵ 添加、可以多部、× 移除），没有「抽几个」和「范围」', async ({ page }) => {
  const sb = (await page.getByTestId('editor-scroll').boundingBox())!
  await dragRandomRow(page, 'char', { x: sb.x + sb.width / 2, y: sb.y + 300 })
  const sec = page.getByTestId('character').last().getByTestId('section').first()
  await sec.locator('.section-head').click({ position: { x: 160, y: 8 } })
  const panel = page.getByTestId('random-inspector')
  await expect(panel.getByTestId('random-works-total')).toHaveText(/全部作品 · 22,223 个角色/)
  await expect(panel.getByTestId('random-count-min')).toHaveCount(0)
  await expect(panel.getByTestId('scope')).toHaveCount(0)
  const search = panel.getByTestId('random-works-search')
  const works = panel.getByTestId('random-works-chips').getByTestId('gacha-rule-chip')
  await search.fill('刀剑')
  await expect(page.getByTestId('random-works-suggest')).toContainText('sword art online')
  await search.press('Enter')
  await expect(works).toHaveCount(1)
  await expect(search).toHaveValue('')
  await expect(sec.getByTestId('random-source')).toHaveText(/^刀剑神域 · [\d,]+$/)
  await expect(sec.locator('[data-testid=chip] .chip-text')).toContainText(['sword art online'])
  await search.fill('pokemon')
  await page.getByTestId('random-works-suggest').locator('[cmdk-item]').filter({ hasText: /^pokemon/ }).first().click()
  await expect(works).toHaveCount(2)
  await expect(sec.getByTestId('random-source')).toHaveText(/^2 部作品 · [\d,]+$/)
  for (let i = 0; i < 3; i++) {
    await panel.getByTestId('random-roll').click()
    await expect(sec.getByTestId('chip')).toHaveCount(2)
    expect(['sword art online', 'pokemon']).toContain(await sec.getByTestId('chip').nth(1).locator('.chip-text').innerText())
  }
  for (let i = 0; i < 2; i++) {
    await works.first().hover()
    await works.first().getByTestId('gacha-rule-chip-remove').click()
  }
  await expect(panel.getByTestId('random-works-chips')).toHaveCount(0)
  await expect(sec.getByTestId('random-source')).toHaveText('角色库全部 · 22,223')
})

test('抽卡页 = 4 个写死范围的模板；Space 抽一组；卡上调的抽几个刷新后还在', async ({ page }) => {
  await page.goto('/#/gacha')
  await expect(page.getByTestId('gacha-template')).toHaveCount(4)
  await expect(page.getByTestId('gacha-panel')).toHaveCount(0)
  await gachaTemplate(page, 'tpl:people')
  await expect(page.getByTestId('gacha-pool-name')).toHaveText(['服装', '发型', '表情', '姿势', '视线'])
  await gachaPool(page, '表情').getByTestId('gacha-tune-toggle').click()
  const all = () => page.getByTestId('gacha-draw').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tagKey).join())
  const before = await all()
  await page.keyboard.press('Space')
  expect(await all()).not.toBe(before)
  await gachaPool(page, '表情').getByTestId('gacha-tune-count-max').getByLabel('最多加一').click()
  await expect(gachaPool(page, '表情').getByTestId('gacha-pool-count')).toHaveText('1–2')
  await page.reload()
  await expect(page.getByTestId('gacha-title')).toHaveText('人物')
  await expect(gachaPool(page, '表情').getByTestId('gacha-pool-count')).toHaveText('1–2')
  await expect(gachaPool(page, '表情').getByTestId('gacha-tune-count-reset')).toContainText('默认为 1')
})

test('调参条默认收起，点卡头「抽几个 · 抽法」展开 / 收起；拖完抽法滑条、抽法框按 ↵ 之后 Space 照样抽一组', async ({ page }) => {
  await gachaTemplate(page, 'tpl:scene')
  const card = gachaPool(page, '地点')
  const toggle = card.getByTestId('gacha-tune-toggle')
  const wrap = card.getByTestId('gacha-tune-wrap')
  await expect(wrap).not.toHaveAttribute('data-open', '')
  await expect(toggle).toContainText('抽法 0.5')
  await expect(card.getByTestId('gacha-tune-dot')).toHaveCount(0)
  await toggle.click()
  await expect(wrap).toHaveAttribute('data-open', '')
  expect(await wrap.evaluate((el) => getComputedStyle(el).transitionDuration.split(',').some((v) => parseFloat(v) >= 0.15))).toBe(true)
  const all = () => page.getByTestId('gacha-draw').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tagKey).join())
  let before = await all()
  await page.keyboard.press('Space')
  await expect.poll(all).not.toBe(before)
  await expect(wrap).toHaveAttribute('data-open', '')
  const slider = card.getByTestId('gacha-tune-pop-slider')
  const t = (await slider.getByRole('slider').boundingBox())!
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2)
  await page.mouse.down()
  await page.mouse.move(t.x + t.width / 2 + 40, t.y + t.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect(card.getByTestId('gacha-tune-dot')).toHaveCount(1)
  before = await all()
  await page.keyboard.press('Space')
  await expect.poll(all).not.toBe(before)
  const input = card.getByTestId('gacha-tune-pop')
  await input.fill('0')
  await input.press('Enter')
  await expect(input).toHaveValue('0')
  before = await all()
  await page.keyboard.press('Space')
  await expect.poll(all).not.toBe(before)
  await toggle.click()
  await expect(wrap).not.toHaveAttribute('data-open', '')
  await expect(toggle).toContainText('纯随机')
})

test('「画师」目录 = 画师库的合集，悬停出 3 张图，拖进区块 = 插入线处添加 artist:，拖到区块之间 = 新建「画师」区块', async ({ page }) => {
  const star = page.getByTestId('template-star').first()
  await star.click()
  await star.click()
  await page.evaluate(async () => {
    const store = (await window.__peImport('/src/store/storage.ts')).safeStorage
    const raw = JSON.parse(store.getItem('pe:library')!)
    raw.state.artistCollections = [{ id: 'fav', title: '收藏', items: [{ name: 'wlop', addedAt: 1 }], createdAt: 0 }]
    store.setItem('pe:library', JSON.stringify(raw))
  })
  await page.reload()
  await expect(page.getByTestId('random-row')).toHaveCount(0)
  await page.locator('[data-testid=lib-folder][data-folder=artists]').click()
  await page.getByTestId('artist-collection-folder').first().click()
  const row = page.getByTestId('artist-row')
  await expect(row).toHaveAttribute('data-name', 'wlop')
  await row.hover()
  await expect(page.getByTestId('artist-preview').getByTestId('artist-media')).toBeVisible()
  const subj = section(page, '主体')
  const n = await subj.getByTestId('chip').count()
  const drag = async (to: { x: number; y: number }) => {
    const b = (await row.boundingBox())!
    await page.mouse.move(b.x + 40, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 3 })
    await page.mouse.move(to.x, to.y, { steps: 12 })
  }
  const last = (await subj.getByTestId('chip').last().boundingBox())!
  await drag({ x: last.x + last.width - 4, y: last.y + last.height / 2 })
  await expect(page.getByTestId('artist-preview')).toHaveCount(0)
  await expect(subj.getByTestId('chip').last()).toHaveAttribute('data-drop', 'after')
  await page.mouse.up()
  await expect(subj.getByTestId('chip')).toHaveCount(n + 1)
  await expect(subj.getByTestId('chip').last()).toHaveAttribute('data-cat', 'artist')
  await page.keyboard.press(`${mod}+z`)
  await expect(subj.getByTestId('chip')).toHaveCount(n)
  const sb = (await subj.boundingBox())!
  await drag({ x: sb.x + sb.width / 2, y: sb.y + sb.height + 4 })
  await page.mouse.up()
  const fresh = subj.locator('xpath=following-sibling::*[1]')
  await expect(fresh.getByTestId('section-name')).toHaveText('画师')
  await expect(fresh.locator('.chip-text')).toHaveText(['wlop'])
})

test('读历史的空档里连按两次 Ctrl+↵ 只发一个出图请求（不重复扣 Anlas）', async ({ page, context }) => {
  // Abort every unmocked NovelAI request so a fetch-mock miss cannot spend Anlas.
  const sub = { tier: 3, active: true, expiresAt: 4102444800, trainingStepsLeft: { fixedTrainingStepsLeft: 1000, purchasedTrainingSteps: 1340 }, usage: { percent: 63, purchasedPercent: 0, timeUntilNextPercent: 4320, isNegative: false } }
  await context.route(/novelai\.net/, (route) =>
    route.request().url().endsWith('/user/subscription')
      ? route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(sub) })
      : route.abort(),
  )
  // Keep the fake stream open so overlapping generation attempts encounter an occupied paid-request lock.
  await page.addInitScript(() => {
    const w = window as unknown as { __genRequests: number }
    const real = window.fetch.bind(window)
    w.__genRequests = 0
    window.fetch = async (input, init) => {
      const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!u.includes('novelai.net/ai/generate-image')) return real(input, init)
      w.__genRequests++
      return new Response(new ReadableStream({ start() {} }), { status: 200 })
    }
  })
  await resetStore(page, { nai: { state: { token: 'pst-e2e-fake-token' }, version: 1 } })
  await page.reload()
  await expect(page.getByTestId('gen-button')).toBeEnabled()
  // Dispatch both presses in one task to expose any await between checking and acquiring the paid-request lock.
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', ctrlKey: true, bubbles: true }))
  })
  await expect(page.getByTestId('gen-button')).toHaveAttribute('data-running', '')
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as unknown as { __genRequests: number }).__genRequests)).toBe(1)
})

test('竖条提示、外壳选区与字体', async ({ page }) => {
  const activeTip = page.locator('[role=tooltip]:not([data-state=closed])')
  await page.mouse.move(720, 890)
  await page.waitForTimeout(900)
  const hoverStarted = Date.now()
  await page.getByTestId('page-editor').hover()
  await expect(activeTip).toBeVisible()
  expect(Date.now() - hoverStarted).toBeGreaterThanOrEqual(400)
  for (const id of ['page-editor', 'page-gallery', 'page-discover']) {
    const button = page.getByTestId(id)
    await expect(button).toHaveText('')
    await button.hover()
    await expect(activeTip).toHaveText((await button.getAttribute('aria-label'))!)
    const tip = (await activeTip.boundingBox())!
    const b = (await button.boundingBox())!
    expect(tip.x).toBeGreaterThan(b.x + b.width)
  }
  await page.getByTestId('chip-lang').hover()
  await expect(activeTip).toContainText('tag 显示语言：')
  await page.getByTestId('theme-toggle').hover()
  await expect(activeTip).toHaveText((await page.getByTestId('theme-toggle').getAttribute('aria-label'))!)
  for (const loc of [page.getByTestId('status-bar'), page.getByTestId('app-rail'), page.getByTestId('section-name').first(), page.getByTestId('template-name').first()]) {
    await expect(loc).toHaveCSS('user-select', 'none')
  }
  await expect(exportBase(page)).toHaveCSS('user-select', 'text')
  await chip(page, 'hair blowing').click()
  await expect(inspector(page).getByTestId('inspector-literal')).toHaveCSS('user-select', 'text')
  await expect(inspector(page).getByTestId('gloss')).toHaveCSS('user-select', 'text')
  await expect(page.getByTestId('status-bar')).toHaveCSS('font-size', '12px')
  const uiFont = await page.locator('body').evaluate((e) => getComputedStyle(e).fontFamily)
  await expect(page.getByTestId('status-bar')).toHaveCSS('font-family', uiFont)
  await expect(page.getByTestId('characters-count')).toHaveCSS('font-family', uiFont)
  await expect(page.getByTestId('template-row').first().locator('span.truncate')).toHaveCSS('font-family', uiFont)
})

test('菜单字号符合 13px 规范', async ({ page }) => {
  await page.keyboard.press('Escape')
  await chip(page, 'hair blowing').click({ button: 'right' })
  for (const item of await page.getByTestId('chip-menu').getByRole('menuitem').all()) {
    await expect(item).toHaveCSS('font-size', '13px')
    await expect(item.locator('svg').first()).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await section(page, '场景').getByTestId('section-more').click()
  for (const item of await page.getByRole('menu').getByRole('menuitem').all()) {
    await expect(item).toHaveCSS('font-size', '13px')
    await expect(item.locator('svg').first()).toBeVisible()
  }
})

test('画师补全标签和首列；1920 画师库九列', async ({ page }) => {
  const input = section(page, '场景').getByTestId('tag-input')
  await input.fill('kantoku')
  const options = page.getByTestId('tag-suggest').getByRole('option')
  const artist = options.filter({ hasText: /^kantoku/ }).first()
  await expect(artist.getByText('画师', { exact: true })).toBeVisible()
  await expect(options.filter({ hasText: 'shizuku (kantoku)' }).getByText('画师', { exact: true })).toHaveCount(0)
  const leading = await artist.evaluate((el) => {
    const text = el.firstElementChild!
    return text.textContent?.includes('kantoku') && Math.abs(text.getBoundingClientRect().left - el.getBoundingClientRect().left - parseFloat(getComputedStyle(el).paddingLeft)) < 2
  })
  expect(leading).toBe(true)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.getByTestId('page-artists').click()
  await expect(page.getByTestId('artist-card').first()).toBeVisible()
  await expect(page.getByTestId('artist-name').first()).toHaveCSS('font-family', await page.locator('body').evaluate((e) => getComputedStyle(e).fontFamily))
  await expect.poll(async () => page.getByTestId('artist-card').evaluateAll((els) => {
    const top = els[0].getBoundingClientRect().top
    return els.filter((e) => Math.abs(e.getBoundingClientRect().top - top) < 2).length
  })).toBe(9)
})

test('我的文档原地重命名、撤销及不能重名', async ({ page }) => {
  await page.getByTestId('new-tab').click()
  const cards = page.getByTestId('start-doc')
  const card = cards.first()
  const oldName = (await card.getByTestId('start-doc-rename').getAttribute('aria-label'))!.replace(/^重命名 /, '')
  await card.hover()
  await expect(card.getByTestId('start-doc-rename').locator('..')).toHaveCSS('opacity', '1')
  await expect(card.getByTestId('start-doc-remove')).toBeVisible()
  await card.getByTestId('start-doc-rename').click()
  await card.getByRole('textbox', { name: '文档名' }).fill('T1 renamed')
  await card.getByRole('textbox', { name: '文档名' }).press('Enter')
  await expect(card).toContainText('T1 renamed')
  await page.locator('[data-sonner-toast]').filter({ hasText: '已重命名为「T1 renamed」' }).getByRole('button', { name: '撤销' }).click()
  await expect(card.getByTestId('start-doc-rename')).toHaveAttribute('aria-label', `重命名 ${oldName}`)
  const otherName = (await cards.nth(1).getByTestId('start-doc-rename').getAttribute('aria-label'))!.replace(/^重命名 /, '')
  await card.hover()
  await card.getByTestId('start-doc-rename').click()
  await card.getByRole('textbox', { name: '文档名' }).fill(otherName)
  await card.getByRole('textbox', { name: '文档名' }).press('Enter')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: `已有同名文档「${otherName}」` })).toBeVisible()
  await expect(page.locator(`[data-testid="start-doc-rename"][aria-label="重命名 ${otherName}"]`)).toHaveCount(1)
  await expect(card.getByTestId('start-doc-rename')).toHaveAttribute('aria-label', `重命名 ${oldName}`)
})

test('AI 未识别 tag 照常应用，参数越界不应用', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  await writeText(page, aiReply({ prompt: [{ id: sceneId, text: 't1 nonexistent tag xyz' }], settings: { width: 1216, height: 832, steps: 24, scale: 999, sampler: 'k_euler' } }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  const dlg = aiDialog(page)
  await expect(dlg).toContainText('尺寸')
  await expect(dlg).toContainText('步数')
  await expect(dlg.getByTestId('ai-import-overview')).toContainText('超出 NAI 的范围')
  await dlg.getByTestId('ai-import-apply').click()
  const unknown = chip(page, 't1 nonexistent tag xyz')
  await expect(unknown).toBeVisible()
  await unknown.click()
  await expect(inspector(page).getByTestId('inspector-source')).toHaveText('未识别')
  await openParams(page)
  await expect(page.getByTestId('set-width')).toHaveValue('1216')
  await expect(page.getByTestId('set-steps').getByRole('slider')).toHaveAttribute('aria-valuenow', '24')
})

test('更多性别复制文字与 NAI 图往返', async ({ page }) => {
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-more-genders').click()
  await page.getByTestId('page-editor').click()
  await page.getByTestId('add-character').click()
  await page.getByTestId('add-character-ext-伪娘').click()
  const genderWords = page.getByTestId('export-char').last().getByTestId('export-gender')
  await expect(genderWords).toHaveText(['boy', 'otoko no ko'])
  const expectedMaleColor = await page.evaluate(() => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--gender-male)'
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  })
  for (const word of await genderWords.all()) await expect(word).toHaveCSS('color', expectedMaleColor)
  await page.getByTestId('copy-more').click()
  await page.getByTestId('copy-all').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('boy, otoko no ko')
  await copyNaiImage(page)
  for (const enabled of [true, false]) {
    if (!enabled) {
      await page.getByTestId('rail-settings').click()
      await page.getByTestId('settings-nav-content').click()
      await page.getByTestId('set-more-genders').click()
      await page.getByTestId('page-editor').click()
    }
    await clickStatusBar(page)
    await page.keyboard.press(`${mod}+v`)
    await pickImportPrompt(page)
    await page.getByTestId('import-submit').click()
    await expect(importDialog(page)).toHaveCount(0)
    const imported = page.getByTestId('character').last()
    await expect(imported).toHaveAttribute('data-g', 'male')
    if (enabled) await expect(imported.getByTestId('gender-name')).toHaveText('伪娘')
    else {
      await expect(imported.getByTestId('gender-name')).toHaveCount(0)
      await expect(chip(imported, 'otoko no ko')).toHaveCount(1)
    }
  }
})

test('发现页和画师库粘图导入返回编辑器', async ({ page }) => {
  await copyNaiImage(page)
  for (const id of ['page-discover', 'page-artists']) {
    await page.getByTestId(id).click()
    await clickStatusBar(page)
    await page.keyboard.press(`${mod}+v`)
    await pickImportPrompt(page)
    await page.getByTestId('import-submit').click()
    await expect(importDialog(page)).toHaveCount(0)
    await expect(page.getByTestId('page-editor')).toHaveAttribute('aria-checked', 'true')
    await expect.poll(() => sectionNames(page, 'base.prompt')).toEqual(['导入'])
  }
})

test('删除区块、角色、模板、目录的确认正文和撤销', async ({ page }) => {
  const confirmAndUndo = async (target: Locator) => {
    const dialog = page.getByTestId('confirm-dialog')
    const description = dialog.locator('[data-slot=alert-dialog-description]')
    await expect(description).toBeVisible()
    const text = (await description.innerText()).trim()
    expect(text.split(/[。！？]/).filter(Boolean)).toHaveLength(1)
    await page.getByTestId('confirm-ok').click()
    await expect(target).toHaveCount(0)
    await page.locator('[data-sonner-toast]').last().getByRole('button', { name: '撤销' }).click()
    await expect(target).toHaveCount(1)
  }
  const scene = section(page, '场景')
  await scene.getByTestId('section-more').click()
  await page.getByRole('menuitem', { name: '删除区块', exact: true }).click()
  await confirmAndUndo(scene)
  const character = page.getByTestId('character').first()
  const id = await character.getAttribute('data-char-id')
  await character.locator('.char-head').click({ button: 'right', position: { x: 220, y: 10 } })
  await page.getByTestId('character-delete').click()
  await confirmAndUndo(page.locator(`[data-testid=character][data-char-id="${id}"]`))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  const template = templateRow(page, '坏笑')
  await template.click({ button: 'right' })
  await page.getByTestId('template-menu-delete').click()
  await confirmAndUndo(template)
  await page.getByTestId('page-library').click()
  const folder = libNode(page, 's:表情')
  await folder.click({ button: 'right' })
  await page.getByTestId('lib-node-delete').click()
  await confirmAndUndo(folder)
})

test('现有悬停提示与模板行取消提示', async ({ page }) => {
  const tip = page.locator('[role=tooltip]:not([data-state=closed])')
  await section(page, '场景').getByTestId('section-name').hover()
  await expect(tip).toHaveText('双击重命名')
  await clickStatusBar(page)
  await page.keyboard.press('Control+d')
  await page.getByTestId('tab').last().hover()
  await expect(tip).toContainText('fork 自')
  expect((await tip.innerText()).split('\n').length).toBeGreaterThan(1)
  await page.keyboard.press('Escape')
  const row = templateRow(page, '坏笑')
  await row.hover()
  await page.waitForTimeout(650)
  await expect(tip).toHaveCount(0)
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('assistant')).toHaveCount(0)
  await expect(page.getByTestId('rail-ai')).toBeDisabled()
  await page.getByTestId('rail-ai').locator('..').hover()
  await expect(tip).toHaveText('请先新建或打开文档')
  await page.getByTestId('page-discover').click()
  await dNode(page, '表情动作').click()
  await page.getByTestId('discover-plus').first().hover()
  await expect(tip).toHaveText('加入购物车')
})

test('默认 NSFW 用于新建空白和抽卡新文档', async ({ page }) => {
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-content').click()
  await page.getByTestId('set-nsfw').click()
  await page.getByTestId('settings-nav-defaults').click()
  await page.getByTestId('doc-defaults').getByTestId('doc-nsfw').click()
  await page.getByTestId('page-editor').click()
  await page.getByTestId('new-tab').click()
  await page.getByTestId('start-new').click()
  const enabled = () => page.evaluate(async () => {
    const t = await window.__peImport('/src/store/tabs.ts')
    return t.getDocStore(t.useTabs.getState().activeId).getState().doc.settings.nsfw
  })
  expect(await enabled()).toBe(true)
  await page.getByTestId('page-gacha').click()
  await page.getByTestId('gacha-roll').first().click()
  await page.getByTestId('gacha-open').click()
  expect(await enabled()).toBe(true)
})

test('再次拖入随机角色新建独立框，旧多人区块重抽只剩一人', async ({ page }) => {
  const editor = (await page.getByTestId('editor-scroll').boundingBox())!
  const point = { x: editor.x + editor.width / 2, y: editor.y + 200 }
  const count = await page.getByTestId('character').count()
  await dragRandomRow(page, 'char', point)
  await dragRandomRow(page, 'char', point)
  await expect(page.getByTestId('character')).toHaveCount(count + 2)
  const sections = page.getByTestId('character').getByTestId('section').filter({ has: page.getByTestId('random-head') })
  await expect(sections).toHaveCount(2)
  await page.evaluate(async () => {
    const t = await window.__peImport('/src/store/tabs.ts')
    const store = t.getDocStore(t.useTabs.getState().activeId)
    const doc = structuredClone(store.getState().doc)
    const s = doc.characters.at(-1).prompt[0]
    s.random.count = [2, 2]
    s.chips = [...s.chips, ...s.chips.map((c: { id: string }) => ({ ...c, id: `${c.id}_legacy` }))]
    store.setState({ doc })
  })
  await page.reload()
  const legacy = page.getByTestId('character').last().getByTestId('section').first()
  await expect.poll(() => legacy.getByTestId('chip').count()).toBeGreaterThan(2)
  await legacy.getByTestId('random-reroll').click()
  await expect.poll(() => legacy.getByTestId('chip').count()).toBeLessThanOrEqual(2)
  await expect.poll(() => legacy.getByTestId('chip').count()).toBeGreaterThan(0)
})

test('开始页卡片和最近关闭的悬停过渡', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await resetStore(page, { theme })
    await page.reload()
    await page.getByTestId('doc-title').waitFor()
    await page.evaluate(async () => {
      const l = (await window.__peImport('/src/store/library.ts')).useLibrary.getState()
      l.pushRecent(l.docs[0].title, l.docs[0].doc)
    })
    await page.getByTestId('new-tab').click()
    await page.mouse.move(2, 890)
    const card = page.getByTestId('start-doc').first()
    const actions = card.getByTestId('start-doc-rename').locator('..')
    await expect(actions).toHaveCSS('opacity', '0')
    const border = await card.evaluate(e => getComputedStyle(e).borderColor)
    await card.hover()
    await expect(actions).toHaveCSS('opacity', '1')
    await expect.poll(() => card.evaluate(e => getComputedStyle(e).borderColor)).not.toBe(border)
    await expect(card.getByTestId('start-doc-remove')).toBeVisible()
    expect(await actions.evaluate(e => parseFloat(getComputedStyle(e).transitionDuration))).toBeGreaterThanOrEqual(.15)
    await page.mouse.move(2, 890)
    await expect(actions).toHaveCSS('opacity', '0')
    const recent = page.getByTestId('start-recent').first()
    const recentBorder = await recent.evaluate(e => getComputedStyle(e).borderColor)
    await recent.hover()
    await expect.poll(() => recent.evaluate(e => getComputedStyle(e).borderColor)).not.toBe(recentBorder)
    await page.mouse.move(2, 890)
    await expect.poll(() => recent.evaluate(e => getComputedStyle(e).borderColor)).toBe(recentBorder)
    for (const button of [page.getByTestId('start-new')]) {
      const bg = await button.evaluate(e => getComputedStyle(e).backgroundColor)
      await button.hover()
      await expect.poll(() => button.evaluate(e => getComputedStyle(e).backgroundColor)).not.toBe(bg)
      expect(await button.evaluate(e => parseFloat(getComputedStyle(e).transitionDuration))).toBeGreaterThanOrEqual(.15)
      await page.mouse.move(2, 890)
      await expect(button).toHaveCSS('background-color', bg)
    }
  }
})

test('画师翻页淡入和收藏筛选重置页码', async ({ page }) => {
  await openArtists(page)
  await page.getByTestId('artist-page-jump').fill('400')
  const [opacity] = await Promise.all([
    page.evaluate(async () => {
      // Sample until the fade has run (a loaded machine can start it after 600ms), at most 3s.
      const samples: number[] = []
      const end = performance.now() + 3000
      while (performance.now() < end) {
        const grid = document.querySelector('[data-testid=artist-grid]')
        const v = grid ? Number(getComputedStyle(grid).opacity) : NaN
        if (grid) samples.push(v)
        if (v >= .99 && samples.some((x) => x > 0 && x < .99)) break
        await new Promise(requestAnimationFrame)
      }
      return samples
    }),
    page.getByTestId('artist-page-jump').press('Enter'),
  ])
  await expect(page.getByTestId('artist-pager').locator('[aria-current="page"]')).toHaveText('400')
  expect(opacity.some(v => v > 0 && v < .99)).toBe(true)
  await expect(page.getByTestId('artist-grid')).toHaveCSS('opacity', '1')
  await page.getByTestId('artist-filter-fav').click()
  await expect(page.getByTestId('artist-pager')).toHaveCount(0)
  await page.getByTestId('artist-filter-all').click()
  await expect(page.getByTestId('artist-pager').locator('[aria-current="page"]')).toHaveText('1')
})

test('矮窗口长回答和连续 Enter 应用 AI 回答', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 })
  const { sceneId } = await copyForAi(page)
  const prompt = [{ id: sceneId, text: 'outdoors' }, ...Array.from({ length: 18 }, (_, i) => ({ name: `长回答区块${i}`, text: Array.from({ length: 16 }, (_, j) => `long tag ${j}`).join(', ') }))]
  await writeText(page, aiReply({ prompt }))
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  const dlg = aiDialog(page)
  await expect(dlg.getByTestId('ai-change')).toHaveCount(19)
  expect(await dlg.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  const apply = dlg.getByTestId('ai-import-apply')
  await expect(apply).toBeInViewport()
  await apply.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(dlg).toHaveCount(0)
  await expect(section(page, '长回答区块17')).toHaveCount(1)
  const ids = await page.getByTestId('section').evaluateAll(els => els.map(e => e.getAttribute('data-section-id')))
  expect(new Set(ids).size).toBe(ids.length)
})

test('tab 和文档卡右键菜单、重命名焦点', async ({ page }) => {
  await page.keyboard.press('Control+s')
  await page.getByTestId('new-tab').click()
  const tabs = page.getByTestId('tab')
  await tabs.first().click({ button: 'right' })
  await expect(tabs.last()).toHaveAttribute('data-active', '')
  await expect(page.getByTestId('tab-menu').getByRole('menuitem')).toHaveText(['重命名', 'fork', '关闭'])
  await page.getByTestId('tab-menu-rename').click()
  await expect(page.getByTestId('tab-rename')).toBeFocused()
  await page.keyboard.press('Escape')
  await tabs.last().click({ button: 'right' })
  await expect(page.getByTestId('tab-menu').getByRole('menuitem')).toHaveText(['关闭'])
  await page.keyboard.press('Escape')
  await page.getByTestId('start-doc').first().click({ button: 'right' })
  await expect(page.getByTestId('start-doc-menu').getByRole('menuitem', { name: '打开', exact: true })).toBeVisible()
  await expect(page.getByTestId('start-doc-menu-delete')).toBeVisible()
  await page.getByTestId('start-doc-menu-rename').click()
  await expect(page.getByTestId('start-doc-title-input')).toBeFocused()
})

test('区块和角色右键', async ({ page }) => {
  const s = section(page, '场景')
  await s.getByTestId('section-more').click()
  const expected = (await page.getByRole('menu').textContent())!
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await expect(page.getByTestId('section-name-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await s.getByTestId('section-more').click()
  await page.keyboard.press('Escape')
  await s.getByTestId('section-name').click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveText(expected)
  await page.getByRole('menuitem', { name: '重命名', exact: true }).click()
  await expect(page.getByTestId('section-name-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await s.getByTestId('section-body').click({ button: 'right', position: { x: 2, y: 2 } })
  await expect(page.getByRole('menu')).toHaveText(expected)
  await page.keyboard.press('Escape')
  await s.getByTestId('chip').first().click({ button: 'right' })
  await expect(page.getByTestId('chip-menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  const c = page.getByTestId('character').first()
  await c.locator('.char-head').click({ button: 'right', position: { x: 220, y: 10 } })
  await expect(page.getByRole('menu')).toContainText('颜色')
  await expect(page.getByRole('menu')).toContainText('性别')
  await expect(page.getByTestId('character-delete')).toBeVisible()
  await page.keyboard.press('Escape')
  await c.getByTestId('section-name').first().click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '删除区块', exact: true })).toBeVisible()
})

test('删除 toast 随撤销和后续编辑收起', async ({ page }) => {
  const remove = async () => {
    await section(page, '场景').getByTestId('section-more').click()
    await page.getByRole('menuitem', { name: '删除区块', exact: true }).click()
    await page.getByTestId('confirm-ok').click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: '已删除区块' })).toBeVisible()
  }
  await remove()
  await page.keyboard.press('Control+z')
  await expect(section(page, '场景')).toBeVisible()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: '已删除区块' })).toHaveCount(0)
  await remove()
  await page.getByTestId('doc-title').fill('后续编辑')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: '已删除区块' })).toHaveCount(0)
})

test('长标题和重复 fork 提示', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 })
  const title = page.getByTestId('doc-title')
  await title.fill('长标题'.repeat(80))
  await page.getByTestId('status-bar').click()
  expect(await title.evaluate((e) => ({ overflow: getComputedStyle(e).textOverflow, scroll: e.scrollLeft }))).toEqual({ overflow: 'ellipsis', scroll: 0 })
  const a = await title.boundingBox()
  for (const id of ['fork-tab', 'save-doc']) {
    const b = await page.getByTestId(id).boundingBox()
    expect(Math.abs((b!.y + b!.height / 2) - (a!.y + a!.height / 2))).toBeLessThan(2)
  }
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+d')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: '已 fork 当前 tab' })).toHaveCount(1)
})

test('1100 宽新建一排和状态栏 tag 叫法', async ({ page }) => {
  await expect(page.getByTestId('status-bar')).toContainText(/\d+ 个 tag/)
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.getByTestId('new-tab').click()
  const boxes = await page.locator('[data-testid=start-new], [data-testid=start-import]').evaluateAll((els) => els.map((e) => ({ y: e.getBoundingClientRect().y, right: e.getBoundingClientRect().right })))
  expect(new Set(boxes.map((b) => Math.round(b.y))).size).toBe(1)
  expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(1100)
})

for (const theme of ['light', 'dark'] as const) {
  test(`R18G 禁用透明度 ${theme}`, async ({ page }) => {
    await page.evaluate(async (theme) => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ theme, nsfw: 'off' }), theme)
    await page.getByTestId('rail-settings').click()
    await page.getByTestId('settings-nav-content').click()
    await expect(page.getByTestId('set-r18g')).toBeDisabled()
    await expect(page.getByTestId('set-r18g-row')).toHaveCSS('opacity', '0.45')
    await expect(page.getByTestId('set-r18g')).toHaveCSS('opacity', '1')
    expect(await page.getByTestId('set-r18g').evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)')
  })
}

test('角色负面空框点击新建', async ({ page }) => {
  const c = page.getByTestId('character').first()
  const empty = c.getByRole('button', { name: '暂无区块。点击此处新建，或将区块模板拖动到此处', exact: true })
  await expect(empty).toBeVisible()
  const boxId = await empty.locator('..').getAttribute('data-testid')
  const box = page.getByTestId(boxId!)
  await empty.click()
  await expect(box.getByTestId('section')).toHaveCount(1)
  await expect(box.getByTestId('section-name')).toHaveText('负面')
})

test('发现搜索占位和模板保存叫法', async ({ page }) => {
  const s = section(page, '场景')
  await s.getByTestId('section-name').click()
  await expect(page.getByTestId('section-inspector-save')).toHaveText('保存为区块模板')
  await s.getByTestId('section-more').click()
  await expect(page.getByTestId('save-template')).toHaveText('保存为区块模板')
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1100, height: 900 })
  await page.goto('/#/discover')
  const search = page.getByPlaceholder('搜索 tag / 中文 / 拼音')
  await expect(search).toBeVisible()
  expect(await search.evaluate((e) => {
    const s = getComputedStyle(e)
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.font = s.font
    return e.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) >= ctx.measureText((e as HTMLInputElement).placeholder).width
  })).toBe(true)
  await resetStore(page, { seed: null })
  await page.goto('/')
  await page.reload()
  await expect(page.getByTestId('template-library')).toContainText('暂无区块模板。选中区块后点击「保存为区块模板」。')
  await page.goto('/#/library')
  await expect(page.getByText('暂无区块模板', { exact: true })).toBeVisible()
  await expect(page.getByTestId('lib-detail-body')).toBeEmpty()
  await expect(page.getByTestId('lib-node')).toHaveCount(2)
  await expect(page.getByTestId('lib-node').nth(0)).toContainText('区块模板')
  await expect(page.getByTestId('lib-node').nth(1)).toContainText('角色模板')
  for (const node of await page.getByTestId('lib-node').all()) await expect(node).toContainText('0')
})

test('连续刷新不显示另一标签页提示', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('[data-testid=other-tab]')) sessionStorage.setItem('batch6-other-tab', 'yes')
    }).observe(document, { subtree: true, childList: true })
  })
  for (let i = 0; i < 4; i++) {
    await page.reload()
    await page.getByTestId('status-bar').waitFor()
    expect(await page.evaluate(() => sessionStorage.getItem('batch6-other-tab'))).toBeNull()
  }
})

test('输入框右键保留原生菜单', async ({ page }) => {
  const nativeMenu = async (field: Locator) => {
    // React can preventDefault during capture or bubbling; inspect the event in a microtask after both have finished.
    await field.evaluate((el) => {
      document.addEventListener('contextmenu', (event) => {
        queueMicrotask(() => {
          el.setAttribute('data-native-menu', String(!event.defaultPrevented && event.target === el))
        })
      }, { capture: true, once: true })
    })
    await field.scrollIntoViewIfNeeded()
    const before = await field.boundingBox()
    await field.click({ button: 'right' })
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(field).toHaveAttribute('data-native-menu', 'true')
    await expect(field).toBeFocused()
    expect(await field.boundingBox()).toEqual(before)
  }
  const scene = section(page, '场景')
  await nativeMenu(scene.getByTestId('tag-input'))
  await scene.getByTestId('tag-input').click()
  await expect(scene.getByTestId('tag-input')).toBeFocused()
  await nativeMenu(scene.getByTestId('tag-input'))
  await scene.getByTestId('section-text-toggle').click()
  await nativeMenu(scene.getByTestId('section-text'))
  await scene.getByTestId('section-name').dblclick()
  await nativeMenu(page.getByTestId('section-name-input'))
  await page.keyboard.press('Escape')
  await nativeMenu(page.getByTestId('character').first().getByTestId('tag-input').first())
})

test('写失败时保存不报成功', async ({ page }) => {
  await page.route('**/api/kv', (r) => r.request().method() === 'PUT' ? r.abort() : r.continue())
  await page.getByTestId('doc-title').fill('batch6-unsaved')
  await expect(page.getByText('无法写入图库文件夹', { exact: true })).toBeVisible()
  await page.keyboard.press('Control+s')
  await expect(page.getByText('已保存至「我的文档」', { exact: true })).toHaveCount(0)
  errors = errors.filter((e) => e.includes('Failed to load resource') === false)
  await page.unroute('**/api/kv')
  await expect(page.getByText('无法写入图库文件夹', { exact: true })).toHaveCount(0, { timeout: 10000 })
  await page.reload()
  await expect(page.getByTestId('doc-title')).toHaveValue('batch6-unsaved')
  await page.getByTestId('new-tab').click()
  await expect(page.getByTestId('start-doc').filter({ hasText: 'batch6-unsaved' })).toHaveCount(1)
})

test('搜索空结果文案与新建合集', async ({ page }) => {
  const query = 'zzbatch6nomatchzz'
  await page.getByTestId('template-filter').fill(query)
  await expect(page.getByTestId('template-library')).toContainText(`未找到匹配「${query}」的模板`)
  await page.getByTestId('template-filter').press('Escape')
  await clickSectionBlank(page, '场景')
  await page.keyboard.press('Control+k')
  await page.getByTestId('template-palette-input').fill(query)
  await expect(page.getByText(`未找到匹配「${query}」的模板`, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+s')
  await page.getByTestId('new-tab').click()
  await page.getByTestId('start-search').fill(query)
  await expect(page.getByText(`未找到匹配「${query}」的文档`, { exact: true })).toBeVisible()
  await page.getByTestId('page-artists').click()
  await expect(page.getByRole('button', { name: '新建合集', exact: true })).toBeVisible()
  await page.getByTestId('artist-search').fill(query)
  await expect(page.getByText(`未找到匹配「${query}」的画师`, { exact: true })).toBeVisible()
  await page.getByTestId('page-discover').click()
  await page.getByPlaceholder('搜索 tag / 中文 / 拼音').fill(query)
  await expect(page.getByText(`此 list 中未找到匹配「${query}」的 tag`, { exact: true })).toBeVisible()
})

test('页面状态栏隔离编辑器计数', async ({ page }) => {
  for (const id of ['discover', 'artists', 'library', 'playground', 'gacha']) {
    await page.getByTestId(`page-${id}`).click()
    await expect(page.getByTestId('status-bar')).not.toContainText(/\d+ 个 tag/)
  }
  await page.getByTestId('rail-settings').click()
  await expect(page.getByTestId('status-bar')).not.toContainText(/\d+ 个 tag/)
  await page.getByTestId('page-editor').click()
  await expect(page.getByTestId('status-bar')).toContainText(/\d+ 个 tag/)
})

test('右栏现行页签叫法', async ({ page }) => {
  await expect(page.getByTestId('right-tab-gen')).toHaveText('图片生成(API)')
  await expect(page.getByTestId('right-tab-copy')).toHaveText('提示词复制')
  await expect(page.getByTestId('rail-settings')).toHaveAttribute('aria-label', '设置')
  await page.getByTestId('export-collapse').click()
  await expect(page.getByTestId('right-tab-copy')).not.toBeVisible()
  await expect(page.getByRole('button', { name: '展开右栏', exact: true })).toBeVisible()
})

test('开始页两节空状态文案', async ({ page }) => {
  await resetStore(page, { seed: null })
  await page.reload()
  await page.getByTestId('new-tab').click()
  await expect(page.getByText('暂无文档 · 在编辑器中点击「保存」或按 Ctrl+S 后显示在此处')).toBeVisible()
  await expect(page.getByText('暂无记录 · 已关闭的 tab 显示在此处')).toBeVisible()
})

test('设置窄侧栏和空画师合集', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 900 })
  await page.getByTestId('rail-settings').click()
  await expect(page.getByTestId('settings-nav')).toHaveCSS('width', '56px')
  await expect(page.locator('[data-testid^=settings-nav-] span:visible')).toHaveCount(0)
  await page.getByTestId('settings-nav-gen').hover()
  await expect(page.getByRole('tooltip')).toHaveText('出图')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByTestId('page-artists').click()
  await page.getByTestId('artist-collection-new').click()
  await page.getByTestId('collection-title-input').fill('补测空合集')
  await page.getByTestId('collection-title-input').press('Enter')
  const empty = page.getByTestId('artist-empty')
  await expect(empty).toBeVisible()
  const center = await empty.evaluate(el => {
    const viewport = el.closest('[data-slot=scroll-area-viewport]')!.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return (box.y + box.height / 2 - viewport.y) / viewport.height
  })
  expect(center).toBeGreaterThanOrEqual(.35)
  expect(center).toBeLessThanOrEqual(.65)
  await page.getByTestId('artist-filter-all').click()
  await findArtist(page, 'dairi')
  await page.getByTestId('artist-name').filter({ hasText: /^dairi$/ }).click()
  await expect(page.getByTestId('status-hint')).toContainText('Esc 收起详情')
  await page.getByTestId('artist-gallery').click()
  await expect(page.getByTestId('artist-lightbox')).toBeVisible()
  await expect(page.getByTestId('status-hint')).toHaveText('← → 上一张 / 下一张 · Esc 关闭')
})

test('双击 tab 改名，↵ 提交', async ({ page }) => {
  const tab = page.getByTestId('tab').first()
  await tab.dblclick()
  const input = page.getByTestId('tab-rename')
  await expect(input).toBeFocused()
  await input.fill('双击改的名字')
  await input.press('Enter')
  await expect(input).toHaveCount(0)
  await expect(tab).toContainText('双击改的名字')
})

test('画师库看大图时 <html data-dim>（桌面程序窗口按钮换浅色），遮罩比普通弹窗深；关掉就去掉', async ({ page }) => {
  await openArtists(page)
  await artistCard(page, 'dairi').click()
  await page.getByTestId('artist-slide').first().click()
  await expect(page.getByTestId('artist-lightbox')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-dim', '')
  const alpha = await page.locator('[data-slot=dialog-overlay]').last().evaluate((el) => {
    const m = getComputedStyle(el).backgroundColor.match(/[\d.]+(?=\)$)/)
    return m ? Number(m[0]) : 1
  })
  expect(alpha).toBeGreaterThanOrEqual(0.8)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('artist-lightbox')).toHaveCount(0)
  await expect(page.locator('html')).not.toHaveAttribute('data-dim')
})

test('弹窗遮罩都是 --overlay、不模糊（Ctrl+K 搜索、删除确认、随机区块「添加分类」）', async ({ page }) => {
  const want = await page.evaluate(() => {
    const p = document.createElement('div')
    p.style.background = 'var(--overlay)'
    document.body.append(p)
    const c = getComputedStyle(p).backgroundColor
    p.remove()
    return c
  })
  const overlay = () =>
    page.locator('[data-slot=dialog-overlay], [data-slot=alert-dialog-overlay]').last().evaluate((el) => {
      const s = getComputedStyle(el)
      return { bg: s.backgroundColor, blur: s.backdropFilter }
    })
  await chip(page, 'smile').click()
  await page.keyboard.press(`${mod}+k`)
  await expect(page.getByTestId('template-palette-input')).toBeFocused()
  expect(await overlay()).toEqual({ bg: want, blur: 'none' })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('template-palette-input')).toHaveCount(0)
  await page.evaluate(async () => (await window.__peImport('/src/store/ui.ts')).useUi.getState().blur())
  await favRows(page).filter({ hasText: '柔和逆光' }).click({ button: 'right' })
  await page.getByTestId('template-menu-delete').click()
  await expect(page.getByTestId('confirm-dialog')).toBeVisible()
  expect(await overlay()).toEqual({ bg: want, blur: 'none' })
  await page.getByTestId('confirm-cancel').click()
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0)
  await page.locator('[data-testid=lib-folder][data-folder=random]').click()
  await page.locator('[data-testid=random-row][data-kind=tag]').click()
  await page.getByTestId('random-insert').click()
  const rnd = page.getByTestId('section').filter({ has: page.getByTestId('random-head') })
  await expect(rnd).toHaveCount(1)
  await rnd.locator('.section-head').click({ position: { x: 200, y: 8 } })
  await page.getByTestId('scope-add-source').click()
  await expect(page.getByTestId('gacha-add-category')).toBeVisible()
  expect(await overlay()).toEqual({ bg: want, blur: 'none' })
})

test('各页侧栏栏头写页面名，同一种字；画师库 / 设置是正文大标题，抽卡模板名和画师库标题一样大', async ({ page }) => {
  const font = (l: Locator) => l.evaluate((el) => { const s = getComputedStyle(el); return `${s.fontSize} ${s.fontWeight}` })
  const fonts: string[] = []
  for (const [rail, name] of [['page-discover', '百科'], ['page-gacha', '抽卡'], ['page-library', '模板管理'], ['page-playground', '设计台']] as const) {
    await page.getByTestId(rail).click()
    const t = page.locator('.pane-title:visible').first()
    await expect(t).toHaveText(name)
    fonts.push(await font(t))
  }
  expect(new Set(fonts).size).toBe(1)
  await page.getByTestId('page-gacha').click()
  const gachaTitle = await font(page.getByTestId('gacha-title'))
  await page.getByTestId('page-artists').click()
  const artistsH1 = page.locator('h1').filter({ hasText: '画师库' })
  await expect(artistsH1).toBeVisible()
  expect(await font(artistsH1)).toBe(gachaTitle)
  await page.getByTestId('rail-settings').click()
  const settingsH1 = page.getByTestId('settings-page').locator('h1').first()
  await expect(settingsH1).toBeVisible()
  expect(parseFloat(await settingsH1.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16)
})

test('画师库、模板管理、百科页头那一行的控件一样高（28）、上下居中对齐', async ({ page }) => {
  const boxes = (sels: string[]) =>
    page.evaluate((sels) => sels.map((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect()
      return { s, h: Math.round(r.height), cy: Math.round(r.y + r.height / 2) }
    }), sels)
  const same = (b: { s: string; h: number; cy: number }[]) => {
    for (const x of b) expect(x.h, x.s).toBe(28)
    expect(Math.max(...b.map((x) => x.cy)) - Math.min(...b.map((x) => x.cy))).toBeLessThanOrEqual(1)
  }
  await openArtists(page)
  same(await boxes(['[data-slot=tabs-list]:has([data-testid=artist-filter-all])', ':has(> [data-testid=artist-sort])', '[data-testid=artist-search]']))
  await page.getByTestId('page-library').click()
  await page.getByTestId('lib-search').waitFor()
  same(await boxes(['[data-slot=tabs-list]:has([data-testid=lib-view-list])', '[data-testid=lib-search]']))
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-search').waitFor()
  same(await boxes(['[data-testid=discover-search]']))
})

test('编辑器两侧栏收起 / 展开是 200ms 的列宽过渡，栏里的内容不跟着挤', async ({ page }) => {
  const grid = page.getByTestId('editor-grid')
  const t = await grid.evaluate((el) => { const s = getComputedStyle(el); return { p: s.transitionProperty, d: s.transitionDuration } })
  expect(t.p).toContain('grid-template-columns')
  expect(t.d).toContain('0.2s')
  const frames = (testId: string) =>
    page.evaluate(async (testId) => {
      const col = document.querySelector('.editor-assistant')!
      ;(document.querySelector(`[data-testid=${testId}]`) as HTMLElement).click()
      const out: { col: number; box: number }[] = []
      const t0 = performance.now()
      while (performance.now() - t0 < 320) {
        await new Promise((r) => requestAnimationFrame(r))
        const box = document.querySelector('[data-testid=template-filter]')?.parentElement?.getBoundingClientRect().width ?? -1
        out.push({ col: Math.round(col.getBoundingClientRect().width), box: Math.round(box) })
      }
      return out
    }, testId)
  const a0 = Math.round((await page.locator('.editor-assistant').boundingBox())!.width)
  const w0 = Math.round((await page.getByTestId('template-filter').locator('..').boundingBox())!.width)
  const shut = await frames('assist-collapse')
  expect(shut.some((f) => f.col > 40 && f.col < a0 - 20), JSON.stringify(shut)).toBe(true)
  // Under a loaded full run the 200ms transition can outlast the 320ms sample, so the end width is polled.
  const colWidth = () => page.locator('.editor-assistant').evaluate((el) => Math.round(el.getBoundingClientRect().width))
  await expect.poll(colWidth).toBe(30)
  const open = await frames('assist-rail')
  const mid = open.filter((f) => f.col > 40 && f.col < a0 - 20)
  expect(mid.length, JSON.stringify(open)).toBeGreaterThan(0)
  for (const f of mid) expect(Math.abs(f.box - w0)).toBeLessThanOrEqual(1)
  await expect.poll(colWidth).toBe(a0)
})

test('模板库、新标签页、画师库的搜索框长得一样（高、圆角、描边、底色、聚焦一圈）', async ({ page }) => {
  const frame = (l: Locator) => l.evaluateHandle((el) => (getComputedStyle(el).borderTopWidth === '0px' ? el.parentElement! : el))
  const look = async (l: Locator) =>
    (await frame(l)).evaluate((el) => {
      const s = getComputedStyle(el as Element)
      return { h: s.height, r: s.borderTopLeftRadius, b: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, bg: s.backgroundColor }
    })
  const ring = async (l: Locator) => {
    await l.focus()
    await page.waitForTimeout(250)
    return (await frame(l)).evaluate((el) => { const s = getComputedStyle(el as Element); return `${s.boxShadow} | ${s.borderTopColor}` })
  }
  const lib = page.getByTestId('template-filter')
  const a = await look(lib)
  const ra = await ring(lib)
  await page.keyboard.press('Escape')
  await page.getByTestId('new-tab').click()
  const start = page.getByTestId('start-search')
  await start.evaluate((el) => (el as HTMLInputElement).blur())
  await page.waitForTimeout(400)
  expect(await look(start)).toEqual(a)
  expect(await ring(start)).toBe(ra)
  await openArtists(page)
  const art = page.getByTestId('artist-search')
  await art.evaluate((el) => (el as HTMLInputElement).blur())
  await page.waitForTimeout(400)
  expect(await look(art)).toEqual(a)
  expect(await ring(art)).toBe(ra)
})

test('画师作品图加载不出来时详情大图写「无法加载图片」', async ({ page }) => {
  await openArtists(page)
  await page.route(/cdn\.donmai\.us/, (r) => r.abort())
  await findArtist(page, 'ciloranko')
  await artistCard(page, 'ciloranko').click()
  await expect(page.getByTestId('artist-detail').getByText('无法加载图片').first()).toBeVisible({ timeout: 10_000 })
  errors = errors.filter((e) => !e.includes('Failed to load resource'))
})

test('抽卡「角色」按 Space：新换的角色卡淡入，锁住的那张不重挂、不闪', async ({ page }) => {
  await page.getByTestId('page-gacha').click()
  await page.locator('[data-testid=gacha-template][data-tpl="tpl:char"]').click()
  const cards = page.getByTestId('gacha-char')
  await expect(cards.first()).toBeVisible()
  await cards.first().getByTestId('gacha-char-lock').click()
  await cards.first().evaluate((el) => el.setAttribute('data-probe', 'locked'))
  await clickStatusBar(page)
  await page.waitForTimeout(300)
  await page.keyboard.press('Space')
  const locked = page.locator('[data-testid=gacha-char][data-probe=locked]')
  await expect(locked).toHaveCount(1)
  const fresh = cards.filter({ hasNot: page.locator('[data-probe]') }).first()
  await expect(fresh).toBeVisible()
  expect(await fresh.evaluate((el) => el.className)).toMatch(/fade-in-0/)
  expect(await locked.evaluate((el) => el.getAnimations().filter((a) => a instanceof CSSAnimation && a.playState === 'running').map((a) => (a as CSSAnimation).animationName))).toEqual([])
})

test('选中态的淡黄底在抽卡模板列表、模板管理的树、百科的树是同一个色', async ({ page }) => {
  const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor)
  await page.getByTestId('page-gacha').click()
  const g = await bg(page.locator('[data-testid=gacha-template][aria-current=true]'))
  await page.getByTestId('page-library').click()
  await page.locator('[data-testid=lib-node][data-node="s:表情"]').click()
  await page.waitForTimeout(250)
  expect(await bg(page.locator('[data-testid=lib-node][data-node="s:表情"]'))).toBe(g)
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-node').first().click()
  const row = page.locator('[data-testid=discover-node][aria-selected=true]').first()
  await expect(row).toBeVisible()
  await page.waitForTimeout(250)
  expect(await bg(row)).toBe(g)
})

test('设计台的「主题」「chip 文字」和设置页用同一个分段控件', async ({ page }) => {
  const cls = (l: Locator) => l.evaluate((el) => `${el.getAttribute('data-slot')} ${el.className} | ${el.firstElementChild?.getAttribute('data-slot')} ${el.firstElementChild?.className}`)
  await page.getByTestId('page-playground').click()
  const theme = await cls(page.getByTestId('pg-theme'))
  expect(await cls(page.getByTestId('pg-chip-lang'))).toBe(theme)
  await page.getByTestId('rail-settings').click()
  await page.getByTestId('settings-nav-gen').click()
  expect(await cls(page.getByTestId('set-format'))).toBe(theme)
})

test('导入弹窗那一排勾是「正面 负面 角色 参数 Seed」，替换当前文档时底部写「参数 N 项」', async ({ page }) => {
  await copyNaiImage(page)
  await clickStatusBar(page)
  await page.keyboard.press(`${mod}+v`)
  await pickImportPrompt(page)
  await expect(importDialog(page)).toBeVisible()
  const labels = await page.locator('[data-testid^=import-type-]').allInnerTexts()
  expect(labels.map((t) => t.replace(/\s*\d+\/\d+$/, '').trim())).toEqual(['正面', '负面', '角色', '参数', 'Seed'])
  await page.getByTestId('import-target-current').click()
  await expect(page.getByTestId('import-summary')).toContainText(/参数 \d+ 项/)
})

test('⋯「粘贴」不让读剪贴板时开「Ctrl+V 粘贴」那一步，在里面 Ctrl+V 照样导入；让读时直接预览', async ({ page }) => {
  const { sceneId } = await copyForAi(page)
  const reply = aiReply({ prompt: [{ id: sceneId, text: 'outdoors, sunset, ' }] })
  await writeText(page, reply)
  await openAiMore(page)
  await page.getByTestId('ai-menu-paste').click()
  await expect(aiDialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(aiDialog(page)).toHaveCount(0)
  await page.evaluate(() => {
    navigator.clipboard.readText = () => Promise.reject(new DOMException('Read permission denied.', 'NotAllowedError'))
  })
  await openAiMore(page)
  await page.getByTestId('ai-menu-paste').click()
  await expect(page.getByTestId('ai-paste')).toBeVisible()
  await expect(page.getByTestId('ai-paste-error')).toHaveAttribute('data-empty', '')
  await page.keyboard.press(`${mod}+v`)
  await expect(aiDialog(page)).toBeVisible()
  await expect(page.getByTestId('ai-paste')).toHaveCount(0)
})

test('助手栏和模板管理的菜单叫法一致（编辑 · 移至目录 · 删除模板 · 删除目录）', async ({ page }) => {
  await favRows(page).filter({ hasText: '柔和逆光' }).click({ button: 'right' })
  const menu = page.locator('[data-slot=context-menu-content], [data-slot=dropdown-menu-content]').last()
  await expect(menu.getByRole('menuitem', { name: /^编辑/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /^删除模板/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByTestId('page-library').click()
  await page.locator('[data-testid=lib-node][data-node="s:表情"]').click()
  await page.getByTestId('lib-item').first().click({ button: 'right' })
  const items = page.getByTestId('lib-item-menu')
  await expect(items.getByRole('menuitem', { name: /^编辑/ })).toBeVisible()
  await expect(items.getByRole('menuitem', { name: /^移至目录/ })).toBeVisible()
  await expect(items.getByRole('menuitem', { name: /^删除模板/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('[data-testid=lib-node][data-node="s:表情"]').click({ button: 'right' })
  await expect(page.getByTestId('lib-node-menu').getByRole('menuitem', { name: /^删除目录/ })).toBeVisible()
})

async function submitDuringImageEncoding(page: Page) {
  const resume = await page.evaluateHandle(() => {
    const { promise, resolve } = Promise.withResolvers<void>()
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      HTMLCanvasElement.prototype.toBlob = encode
      void promise.then(() => encode.apply(this, args))
    }
    return resolve
  })
  await page.getByTestId('template-edit-file').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from(PNG_1PX, 'base64') })
  await page.getByTestId('template-edit-name').press('Enter')
  await resume.evaluate((finish) => finish())
}
