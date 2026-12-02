import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await isolate(page.context())
  const errors = []
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(E2E_URL)
  await resetStore(page, { seed: null })
  await page.reload()
  const tab = page.locator('[data-testid=tab][data-active]')
  const section = page.getByTestId('section').first()
  const input = section.getByTestId('section-text')
  const openSaved = () => page.getByTestId('start-doc').first().getByRole('button', { name: /打开/ }).click()

  await page.getByTestId('doc-title').fill('Draft on save')
  await page.keyboard.press('Control+s')
  await tab.getByTestId('close-tab').click()
  await openSaved()
  await section.getByTestId('section-text-toggle').click()
  await page.keyboard.press('Control+s')
  await input.fill('rain, blue sky')
  await input.evaluate((el) => el.setSelectionRange(6, 10, 'backward'))
  await expect(tab).not.toHaveAttribute('data-unsaved', '')
  await input.press('Control+s')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('rain, blue sky, ')
  expect(await input.evaluate((el) => [el.selectionStart, el.selectionEnd, el.selectionDirection])).toEqual([6, 10, 'backward'])
  await expect(tab).not.toHaveAttribute('data-unsaved', '')
  await tab.getByTestId('close-tab').click()
  await openSaved()
  await expect(input).toHaveValue('rain, blue sky, ')

  await input.fill('sunshine')
  await tab.dispatchEvent('mousedown', { button: 1 })
  await page.getByTestId('confirm-ok').click()
  await openSaved()
  await expect(input).toHaveValue('sunshine, ')
  expect(errors).toEqual([])
  console.log('通过 Ctrl+S、焦点和选区恢复、重开文档、中键关闭时保存草稿')
} finally {
  await browser.close()
}
