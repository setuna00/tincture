import { expect, test, type Page } from '@playwright/test'
import { GOOD_KEY, startFakeAi } from './fake-ai.mjs'
import { seed } from './gallery-seed.mjs'
import { isolate, resetStore } from './store.mjs'

test.use({ screenshot: 'off' })

let errors: string[] = []
test.beforeEach(async ({ page, context, baseURL }) => {
  errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await isolate(context, baseURL)
  await context.route(/novelai\.net/, (route) => route.request().url().endsWith('/user/subscription')
    ? route.fulfill({ json: { tier: 3, active: true } })
    : route.abort())
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page, { prefs: { historyOpen: true, galleryStack: false }, nai: { state: { token: 'pst-test' }, version: 1 } })
  await page.reload()
  await page.getByTestId('status-bar').waitFor()
})

test.afterEach(() => expect(errors).toEqual([]))

async function holdKey(page: Page, key: string) {
  await page.keyboard.down(key)
  await page.keyboard.down(key)
  await page.keyboard.up(key)
}

async function seedHistory(page: Page) {
  const tab = await page.evaluate(async () => {
    const { getDocStore, useTabs } = await window.__peImport('/src/store/tabs.ts')
    const id = useTabs.getState().activeId
    return getDocStore(id).getState().doc.meta.docId ?? id
  })
  await seed(page, 3, { tab })
  await page.reload()
  await expect.poll(() => storedCount(page)).toBe(3)
}

// Older segments close to a cover, so count what each segment holds.
const storedCount = async (page: Page) =>
  (await page.getByTestId('history-segment').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.count)))).reduce((a, b) => a + b, 0)

for (const [node, count] of [['s:光照', 2], ['c:孤独摇滚！', 1]] as const) {
  test(`移到：${node} 需要先选目的地`, async ({ page }) => {
    await page.getByTestId('page-library').click()
    await page.locator(`[data-testid=lib-node][data-node="${node}"]`).click()
    const items = page.getByTestId('lib-item')
    const before = await items.count()
    const moving = (await items.getByTestId('lib-item-name').allTextContents()).slice(0, count)
    await items.first().click()
    if (count > 1) await items.nth(1).click({ modifiers: ['Control'] })
    await page.getByTestId('lib-detail-move').click()
    const search = page.getByTestId('lib-move-search')
    const selected = page.getByTestId('lib-move-menu').getByRole('option', { selected: true })
    await expect(search).toBeFocused()
    await expect(selected).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(search).toBeVisible()
    await expect(items).toHaveCount(before)
    await search.fill('新位置')
    await expect(page.getByTestId('lib-move-create')).toHaveAttribute('aria-selected', 'true')
    await search.fill('')
    await expect(selected).toHaveCount(0)
    await expect(search).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(selected).toHaveAttribute('data-target', '')
    await page.keyboard.press('Enter')
    await expect(search).toBeHidden()
    await page.locator(`[data-testid=lib-node][data-node="${node[0]}:∅"]`).click()
    for (const name of moving) await expect(items.filter({ has: page.getByText(name, { exact: true }) })).toBeVisible()
  })
}

test('拖入普通图片后回车保留已有底图', async ({ page }) => {
  const drop = (width: number) => page.evaluate(async (width) => {
    const canvas = new OffscreenCanvas(width, 64)
    canvas.getContext('2d')!.fillRect(0, 0, width, 64)
    const blob = await canvas.convertToBlob()
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], 'plain.png', { type: 'image/png' }))
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
  }, width)
  const baseWidth = () => page.evaluate(async () => {
    const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
    return getDocStore(useTabs.getState().activeId).getState().doc.settings.baseImage?.width
  })
  await drop(64)
  await page.getByTestId('intake-ref-base').click()
  await expect.poll(baseWidth).toBe(64)
  await page.getByTestId('image-intake').waitFor({ state: 'hidden' })
  await drop(128)
  await expect(page.getByTestId('image-intake')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('image-intake')).toBeVisible()
  expect(await baseWidth()).toBe(64)
})

test('双击发送后继续接收假 AI 回复，单击停止仍然有效', async ({ page }) => {
  const fake = await startFakeAi()
  try {
    await page.evaluate(async ({ url, key }) => {
      const ai = (await window.__peImport('/src/store/ai.ts')).useAi.getState()
      ai.saveService({ id: 'fake', preset: 'custom', url, key, model: 'fake-model' })
      ai.setCurrent('fake')
    }, { url: fake.url, key: GOOD_KEY })
    fake.reply({ text: '测试'.repeat(40), chunks: 40, delayMs: 100 })
    await page.getByTestId('rail-ai').click()
    await page.getByTestId('ai-chat-input').fill('测试双击')
    const send = page.getByTestId('ai-chat-send')
    await send.dblclick()
    await expect(page.getByTestId('ai-chat-streaming')).toContainText('测试'.repeat(8))
    await expect(send).toHaveAttribute('data-stop', '')
    await send.click()
    await expect(page.getByTestId('ai-chat-error')).toContainText('已停止')
    expect(fake.requests.filter((r) => r.url === '/v1/chat/completions')).toHaveLength(1)
  } finally {
    await fake.close()
  }
})

test('模板行按住回车只插一次，Ctrl+D 按住只开一个 tab', async ({ page }) => {
  const row = page.getByTestId('template-row').first()
  const sections = page.getByTestId('section')
  const before = await sections.count()
  await row.focus()
  await holdKey(page, 'Enter')
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(sections).toHaveCount(before)
  await holdKey(page, 'Enter')
  await expect(sections).toHaveCount(before + 1)
  const tabs = page.getByTestId('tab')
  const initial = await tabs.count()
  await page.keyboard.down('Control')
  await holdKey(page, 'd')
  await page.keyboard.up('Control')
  await expect(tabs).toHaveCount(initial + 1)
})

test('历史按住 Delete 只删一张，图库按住 F 只收藏一次', async ({ page }) => {
  await seedHistory(page)
  const items = page.getByTestId('history-item')
  await items.first().click()
  await page.getByTestId('history-list').focus()
  await holdKey(page, 'Delete')
  await expect.poll(() => storedCount(page)).toBe(2)
  await page.getByTestId('page-gallery').click()
  const cell = page.locator('[data-gid]').first()
  await cell.click()
  await holdKey(page, 'f')
  await expect(cell).toHaveAttribute('data-fav', '')
  await page.keyboard.press('f')
  await expect(cell).not.toHaveAttribute('data-fav', '')
})

test('重新选钢笔保留路径，按住 Backspace 只撤一个点', async ({ page }) => {
  await seedHistory(page)
  await page.getByTestId('tool-inpaint').click()
  const pen = page.getByTestId('mask-pen')
  await pen.click()
  const box = (await page.getByTestId('inpaint-image').boundingBox())!
  for (const [x, y] of [[0.25, 0.25], [0.6, 0.25], [0.6, 0.6]]) {
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y)
  }
  const points = page.getByTestId('inpaint-path').locator('circle')
  await expect(points).toHaveCount(3)
  await page.keyboard.press('p')
  await expect(points).toHaveCount(3)
  await pen.click()
  await expect(points).toHaveCount(3)
  await holdKey(page, 'Backspace')
  await expect(points).toHaveCount(2)
  await page.keyboard.press('b')
  await page.keyboard.press('p')
  await expect(points).toHaveCount(0)
})

test('百科存为模板时 Ctrl+L 保留页面和草稿，关闭后可打开问 AI', async ({ page }) => {
  await page.getByTestId('page-discover').click()
  await page.evaluate(async () => (await window.__peImport('/src/store/discover.ts')).useDiscover.getState().addCart(['ponytail']))
  await page.getByTestId('discover-cart-save').click()
  const name = page.getByTestId('discover-save-name')
  await name.fill('未保存的发型')
  await name.press('Control+l')
  await expect(page.getByTestId('page-discover')).toHaveAttribute('aria-checked', 'true')
  await expect(name).toHaveValue('未保存的发型')
  await name.press('Escape')
  await page.getByTestId('discover-cart-put').click()
  await page.getByTestId('discover-put-search').press('Control+l')
  await expect(page.getByTestId('discover-put')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('discover-put')).toHaveCount(0)
  await page.keyboard.press('Control+l')
  await expect(page.getByTestId('ai-chat')).toBeVisible()
})
