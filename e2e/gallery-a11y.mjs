import { chromium, expect } from '@playwright/test'
import { seedStacks } from './gallery-stacks-seed.mjs'
import { blockAI, E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  await isolate(context)
  await blockAI(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto(E2E_URL)
  await resetStore(page, { prefs: { galleryNames: false, galleryByDoc: false } })
  await page.reload()
  await page.getByTestId('app-rail').waitFor()
  const { ids } = await seedStacks(page)
  await page.goto(`${E2E_URL}#/gallery`)
  await page.reload()

  const list = page.getByRole('listbox', { name: '全部', exact: true })
  await expect(list).toHaveAttribute('aria-multiselectable', 'true')
  const stack = list.getByRole('option', { name: '雨夜芙莉莲 · 4 张', exact: true }).first()
  await stack.click({ position: { x: 30, y: 60 } })
  await expect(stack).toHaveAttribute('aria-selected', 'true')
  await expect(list).toHaveAttribute('aria-activedescendant', await stack.getAttribute('id'))
  await expect(list).toBeFocused()
  expect(await list.evaluate((el) => el.matches(':focus-visible'))).toBe(false)

  await page.evaluate(async () => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ galleryStack: false }))
  await expect(list.getByTestId('gallery-stack')).toHaveCount(0)
  const first = list.getByRole('option').first()
  const firstId = await first.getAttribute('id')
  const secondId = await list.getByRole('option').nth(1).getAttribute('id')
  await first.click({ position: { x: 30, y: 60 } })
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await expect(list).toHaveAttribute('aria-activedescendant', firstId)
  await page.keyboard.press('Shift+Tab')
  await expect(list).not.toBeFocused()

  const viewport = page.locator('[data-testid=gallery-grid] [data-slot=scroll-area-viewport]')
  const scrolled = await viewport.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  expect(scrolled).toBeGreaterThan(0)
  await expect(list).not.toHaveAttribute('aria-activedescendant', /.+/)
  await page.keyboard.press('Tab')
  await expect(list).toBeFocused()
  expect(await list.evaluate((el) => el.matches(':focus-visible'))).toBe(true)
  expect(await viewport.evaluate((el) => el.scrollTop)).toBe(scrolled)
  await viewport.evaluate((el) => { el.scrollTop = 0 })
  await expect(list).toHaveAttribute('aria-activedescendant', firstId)
  await expect(list.getByRole('option', { selected: true })).toHaveCount(1)
  await expect(first).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(list).toHaveAttribute('aria-activedescendant', secondId)
  const selected = list.getByRole('option', { selected: true })
  const imageId = await selected.getAttribute('data-gid')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('gallery-viewer-image')).toHaveAttribute('data-id', imageId)
  await page.keyboard.press('Escape')

  const fav = page.locator('[data-scope="fav"]')
  await fav.focus()
  await page.keyboard.press('Space')
  await expect(fav).toHaveAttribute('aria-current', 'true')
  const favorite = page.getByRole('listbox', { name: '收藏', exact: true }).getByRole('option', { name: '雨夜芙莉莲', exact: true })
  await expect(favorite).toHaveAttribute('data-gid', ids['d_rain:4:2'])
  expect(errors).toEqual([])
  console.log('PASS gallery listbox names, selection, focus, virtual scrolling, keyboard navigation and scope activation')
} finally {
  await browser.close()
}
