import { expect, test, type Page } from '@playwright/test'
import { isolate, resetStore } from './store.mjs'

test.use({ screenshot: 'off' })

test.beforeEach(async ({ page, context, baseURL }) => {
  await isolate(context, baseURL)
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
})

async function openFaceTags(page: Page) {
  await page.getByTestId('page-discover').click()
  await page.getByTestId('discover-list').click()
  await page.getByTestId('discover-list-item').filter({ hasText: '樱花场景' }).click()
  await page.getByTestId('discover-node').filter({ hasText: '人物' }).first().click()
  return page.locator('[data-testid="discover-atom"][data-title="表情"]')
}

test('自建 list 的 × 可以撤销，tag 回到原位置', async ({ page }) => {
  const card = await openFaceTags(page)
  const textView = card.getByTestId('discover-text-toggle')
  await textView.click()
  const raw = await card.getByTestId('discover-text').inputValue()
  await textView.click()
  const rows = card.getByTestId('discover-row')
  const names = () => rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-name')))
  await rows.nth(2).waitFor()
  const before = await names()
  const middle = rows.nth(1)
  await middle.hover()
  await middle.getByTestId('discover-row-remove').click()
  await expect(rows).toHaveCount(before.length - 1)
  expect(await names()).not.toContain(before[1])
  await page.locator('[data-sonner-toast]').filter({ hasText: '已移除 1 个' }).getByRole('button', { name: '撤销' }).click()
  await expect.poll(names).toEqual(before)
  await textView.click()
  await expect(card.getByTestId('discover-text')).toHaveValue(raw)
})

test('清空购物车后加入 tag，旧撤销保留新内容', async ({ page }) => {
  const rows = (await openFaceTags(page)).getByTestId('discover-row')
  const add = async (index: number) => {
    const row = rows.nth(index)
    await row.hover()
    await row.getByTestId('discover-plus').click()
  }
  await add(0)
  await page.getByTestId('discover-cart-clear').click()
  await add(1)
  const name = await rows.nth(1).getAttribute('data-name')
  await page.locator('[data-sonner-toast]').filter({ hasText: '已清空购物车' }).getByRole('button', { name: '撤销' }).click()
  const items = page.getByTestId('discover-cart-item')
  await expect(items).toHaveCount(1)
  await expect(items).toHaveAttribute('data-name', name!)
})

test('同一模板连存两次，第一次保存的撤销保留第二次编辑', async ({ page }) => {
  await page.getByTestId('page-library').click()
  let item = page.getByTestId('lib-item').first()
  for (const name of ['第一次保存', '第二次保存']) {
    await item.dblclick()
    await page.getByTestId('template-edit-name').fill(name)
    await page.getByTestId('template-edit-save').click()
    await expect(page.getByTestId('template-edit')).toHaveCount(0)
    item = page.locator(`[data-testid="lib-item"][data-name="${name}"]`)
  }
  await page.locator('[data-sonner-toast]').filter({ hasText: '第二次保存' }).hover()
  await page.locator('[data-sonner-toast]').filter({ hasText: '第一次保存' }).getByRole('button', { name: '撤销' }).click()
  await expect(item).toBeVisible()
})
