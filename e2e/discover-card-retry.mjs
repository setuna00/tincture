import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 } })
  await isolate(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(E2E_URL)
  await resetStore(page, { prefs: { discoverNode: { b: '外观/头发/发型' } } })

  const treeFile = /\/(?:assets|src)\/.*\btree(?:-[\w-]+)?\.json\.gz$/
  await page.route(treeFile, (route) => route.abort())
  await page.reload()
  await page.getByTestId('page-discover').click()
  const failure = page.getByText('无法加载分类数据', { exact: true })
  await expect(page.getByTestId('discover-nodes').getByText('无法加载分类数据')).toBeVisible()
  await expect(failure).toHaveCount(2)
  await expect(page.getByText('加载中…', { exact: true })).toHaveCount(0)

  await page.getByTestId('page-editor').click()
  await page.unroute(treeFile)
  const retry = page.waitForResponse((response) => treeFile.test(response.url()) && response.ok())
  await page.getByTestId('page-discover').click()
  await retry
  const row = page.locator('[data-testid=discover-row][data-name="twintails"]').first()
  await expect(row).toBeVisible()
  await expect(failure).toHaveCount(0)
  console.log('分类数据加载失败后，切页返回已重新请求并显示分类内容')

  for (const width of [1100, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await row.hover()
    const card = page.locator('[data-discover-card]')
    await expect(card.getByTestId('discover-zh')).toBeVisible()
    await card.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
    const size = await card.evaluate((el) => {
      const { left, right, width } = el.getBoundingClientRect()
      const clipped = [...el.querySelectorAll('*')].some((child) =>
        child instanceof HTMLElement && child.clientWidth > 0 && child.scrollWidth > child.clientWidth + 1)
      return { left, right, width, rem: parseFloat(getComputedStyle(document.documentElement).fontSize), clipped }
    })
    expect(size.left).toBeGreaterThanOrEqual(0)
    expect(size.right).toBeLessThanOrEqual(width)
    expect(size.clipped).toBe(false)
    if (width === 1440) expect(size.width).toBe(20 * size.rem)
    console.log(`${width}px 窗口：卡片宽 ${size.width}px，右边缘 ${size.right}px，内容完整`)
    await page.mouse.move(0, 0)
    await expect(card).toBeHidden()
  }
  expect(errors).toEqual([])
} finally {
  await browser.close()
}
