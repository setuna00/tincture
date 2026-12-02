import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  await isolate(context)
  const page = await context.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(String(error)))
  await page.goto(E2E_URL)
  await resetStore(page)
  await page.reload()
  await page.getByTestId('chip').first().waitFor()
  await page.getByTestId('rail-settings').click()

  const status = page.getByTestId('token-status')
  await expect(status).toHaveRole('status')
  await expect(status).toHaveAttribute('aria-live', 'polite')
  const token = page.getByTestId('set-token')
  const help = page.getByText(/Get Persistent API Token/, { exact: false })
  await expect(token).toHaveAttribute('aria-describedby', [await status.getAttribute('id'), await help.getAttribute('id')].join(' '))
  await expect(token).toHaveAccessibleDescription([await status.innerText(), await help.innerText()].join(' '))
  await expect(page.getByTestId('set-always-opus')).toHaveAccessibleDescription('状态栏显示 Opus 免费额度 仅适用于 Opus 订阅')

  await page.getByTestId('settings-nav-gen').click()
  const tabs = page.getByTestId('set-alpha').getByRole('tablist')
  const label = page.getByText('Alpha 模式', { exact: true })
  const hint = page.getByTestId('settings-hint').filter({ hasText: 'Straight：' })
  await expect(tabs).toHaveAttribute('aria-labelledby', await label.getAttribute('id'))
  await expect(tabs).toHaveAccessibleName(await label.innerText())
  await expect(tabs).toHaveAttribute('aria-describedby', await hint.getAttribute('id'))
  await expect(tabs).toHaveAccessibleDescription(await hint.innerText())
  await page.getByTestId('set-alpha-pre').click()
  await expect(tabs).toHaveAccessibleDescription(/Premultiplied：/)

  const stream = page.getByTestId('set-stream')
  const streamHint = page.getByText('生成时显示中间图', { exact: true })
  await expect(stream).toHaveAttribute('aria-describedby', await streamHint.getAttribute('id'))
  await expect(stream).toHaveAccessibleDescription(await streamHint.innerText())
  await stream.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(stream).toBeFocused()
  await expect(stream).toHaveCSS('outline-style', 'solid')
  await expect(stream).toHaveCSS('outline-offset', '2px')
  await stream.press('Space')
  await expect(stream).not.toBeChecked()
  await expect(stream).toHaveAccessibleDescription('生成时仅显示进度')
  await expect(stream).toHaveCSS('outline-width', '2px')
  assert.deepEqual(errors, [])
  console.log('Settings accessibility checks passed')
} finally {
  await browser.close()
}
