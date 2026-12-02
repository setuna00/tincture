import { expect, test } from '@playwright/test'
import { isolate, resetStore } from './store.mjs'

test('template hover transitions and subsection exit retains its content for a frame', async ({ page, baseURL }) => {
  await isolate(page.context(), baseURL)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
  const row = page.getByTestId('template-row').first()
  await expect(row).toHaveCSS('transition-property', /background-color/)
  await expect(row).toHaveCSS('transition-duration', /0\.09s/)
  await page.getByTestId('character').nth(1).locator('.chip-text').getByText('long hair', { exact: true }).click()
  const related = page.getByTestId('related')
  await expect(related.getByTestId('related-chip').first()).toBeVisible()
  const exiting = await related.evaluate(async (section) => {
    section.querySelector('button')!.click()
    await new Promise(requestAnimationFrame)
    return section.hasAttribute('data-collapsed') && !!section.querySelector('[inert] [data-testid=related-chip]')
  })
  expect(exiting).toBe(true)
  await expect(related.getByTestId('related-chip')).toHaveCount(0)
})
