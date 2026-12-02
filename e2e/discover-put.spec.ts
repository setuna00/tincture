import { expect, test } from '@playwright/test'
import { isolate, resetStore } from './store.mjs'

test.use({ screenshot: 'off' })

test('同一批 tag 重新加入 list 时清空搜索并选中上次成功加入的节点', async ({ page, context, baseURL }) => {
  await isolate(context, baseURL)
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
  await page.getByTestId('page-discover').click()
  await page.evaluate(async () => (await window.__peImport('/src/store/discover.ts')).useDiscover.getState().addCart(['ponytail']))

  const open = page.getByTestId('discover-cart-put')
  const search = page.getByTestId('discover-put-search')
  const selected = page.getByRole('option', { selected: true })
  await open.click()
  await search.fill('测试收藏')
  await expect(page.getByTestId('discover-put-create')).toHaveAttribute('aria-selected', 'true')
  await search.press('Enter')

  await open.click()
  await expect(search).toHaveValue('')
  await expect(selected).toHaveAttribute('data-path', '测试收藏')
  await search.fill('发型')
  await expect(selected).toHaveAttribute('data-path', '人物 / 发型')
  await search.press('Escape')

  await open.click()
  await expect(search).toHaveValue('')
  await expect(selected).toHaveAttribute('data-path', '测试收藏')
})

test('第一次打开不预选节点，↵ 和按钮都不加；选了节点后 ↵ 才加，之后默认选它', async ({ page, context, baseURL }) => {
  await isolate(context, baseURL)
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
  await page.getByTestId('page-discover').click()
  await page.evaluate(async () => (await window.__peImport('/src/store/discover.ts')).useDiscover.getState().addCart(['ponytail']))

  const open = page.getByTestId('discover-cart-put')
  const dialog = page.getByTestId('discover-put')
  const search = page.getByTestId('discover-put-search')
  const selected = page.getByRole('option', { selected: true })
  await open.click()
  await expect(page.getByTestId('discover-put-node').first()).toBeVisible()
  await expect(selected).toHaveCount(0)
  await expect(page.getByTestId('discover-put-ok')).toBeDisabled()
  await search.press('Enter')
  await expect(dialog).toBeVisible()
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

  await page.locator('[data-testid=discover-put-node][data-path="人物 / 发型"]').click()
  await expect(page.getByTestId('discover-put-ok')).toBeEnabled()
  await search.focus()
  await search.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('[data-sonner-toast]').last()).toContainText('人物 / 发型')

  await open.click()
  await expect(selected).toHaveAttribute('data-path', '人物 / 发型')
})
