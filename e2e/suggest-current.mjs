import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await isolate(page.context())
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage
    const held = []
    window.releaseSearch = () => held.splice(0).forEach((send) => send())
    Worker.prototype.postMessage = function (msg, ...rest) {
      const reply = (data) => this.dispatchEvent(new MessageEvent('message', { data: { id: msg.id, ...data } }))
      if (msg.type === 'search' && msg.q === 'blue') {
        held.push(() => reply({ hits: ['blue eyes', 'blue hair'].map((name) => ({ name, via: 'name' })) }))
      } else if (msg.type === 'recommend' && msg.seeds[0]?.name === 'cherry blossoms') {
        const names = msg.opts.maxLevel === 1 ? ['white rose', 'pink rose'] : ['blue rose', 'red rose']
        const name = names[Number(!!msg.opts.fresh)]
        queueMicrotask(() => reply({ recs: [{ name, score: 1, because: 'cherry blossoms' }] }))
      } else {
        post.call(this, msg, ...rest)
      }
    }
  })
  await page.goto(E2E_URL)
  const by = (id) => page.getByTestId(id)
  await by('status-bar').waitFor()
  await resetStore(page, { prefs: { nsfw: 'r18' } })
  await page.reload()

  const section = by('section').filter({ has: by('section-name').getByText('主体', { exact: true }) }).first()
  const input = section.getByTestId('tag-input')
  const chips = section.getByTestId('chip')
  await chips.first().waitFor()
  const initialCount = await chips.count()
  await input.fill('hair')
  await expect(by('tag-suggest').getByRole('option').nth(1)).toBeVisible()
  await input.fill('blue')
  await input.press('ArrowDown')
  await input.press('Enter')
  await expect(chips).toHaveCount(initialCount)
  await page.evaluate(() => window.releaseSearch())
  await expect(chips).toHaveCount(initialCount + 1)
  await expect(chips.last()).toContainText('blue hair')
  console.log('ok   editor confirms the navigated row of the current query')

  await by('chip').filter({ has: page.locator('.chip-text').getByText('cherry blossoms', { exact: true }) }).first().click()
  const names = by('section-recs').locator('[data-testid=rec-chip] .chip-text')
  await expect(names).toHaveText(['blue rose', 'red rose'])
  await page.evaluate(async () => (await window.__peImport('/src/store/prefs.ts')).usePrefs.getState().set({ nsfw: 'off' }))
  await expect(names).toHaveText(['white rose', 'pink rose'])
  console.log('ok   common and fresh recommendations use the new content level for the same tag')

  await by('page-discover').click()
  const search = by('discover-search')
  await search.fill('white sh')
  await expect(by('discover-search-hit').first()).toHaveAttribute('data-name', 'white shirt')
  await search.fill('blue')
  await search.press('Enter')
  await expect(search).toBeFocused()
  await expect(page.locator('[data-located]')).toHaveCount(0)
  await page.evaluate(() => window.releaseSearch())
  await expect(by('discover-search-hit').first()).toHaveAttribute('data-name', 'blue eyes')
  await search.press('Enter')
  await expect(page.locator('[data-testid=discover-row][data-located]').first()).toContainText('blue eyes')
  expect(errors).toEqual([])
  console.log('ok   discover locates only a settled result')
} finally {
  await browser.close()
}
