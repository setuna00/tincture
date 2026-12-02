import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await isolate(page.context())
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  const t = (id) => page.getByTestId(id)
  await page.goto(E2E_URL)
  await resetStore(page)
  await page.reload()
  const template = t('tpl-fav').getByTestId('template-row').first()
  await template.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: '插入到正面末尾', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.locator('[data-testid=lib-folder][data-folder=random]').click()
  for (const [kind, label] of [['tag', '插入到正面末尾'], ['char', '添加为新角色']]) {
    await page.locator(`[data-testid=random-row][data-kind=${kind}]`).click({ button: 'right' })
    await expect(t('random-menu-insert')).toHaveText(label)
    await page.keyboard.press('Escape')
    await expect(t('random-menu-insert')).toHaveCount(0)
  }

  for (const [kind, field, empty] of [['section', 'folder', '根目录'], ['character', 'work', '无所属作品']]) {
    await page.evaluate(async ({ kind, field, empty }) => {
      const { useLibrary } = await window.__peImport('/src/store/library.ts')
      const { openTemplateEdit } = await window.__peImport('/src/components/assistant/template-edit.tsx')
      const key = kind === 'section' ? 'sectionTemplates' : 'characterTemplates'
      const originals = useLibrary.getState()[key]
      const fixtures = Array.from({ length: 20 }, (_, i) => {
        const name = 'Picker-' + String(i).padStart(2, '0')
        return { ...originals[0], name, id: kind + name, [field]: i === 0 ? empty : name }
      })
      useLibrary.setState({ [key]: [...originals, ...fixtures] })
      openTemplateEdit(fixtures.at(-1).id, kind)
    }, { kind, field, empty })
    const picker = 'template-edit-' + field
    const search = t(picker + '-search')
    const selected = t(picker + '-menu').getByRole('option', { selected: true })
    await t(picker).click()
    await expect(selected).toHaveText('Picker-19')
    await expect(selected).toBeInViewport({ ratio: 0.99 })
    await search.press('Enter')
    await expect(t(picker + '-value')).toHaveText('Picker-19')
    await t(picker).click()
    await search.fill('Picker-01')
    await expect(selected).toHaveText('Picker-01')
    await search.fill('')
    const named = field === 'work' ? '[data-work]' : '[data-path]'
    await t(picker + '-option').and(page.locator(named)).getByText(empty, { exact: true }).click()
    await t(picker).click()
    await expect(selected).toHaveAttribute(field === 'work' ? 'data-work' : 'data-path', empty)
    const emptyOption = field === 'work' ? t(picker + '-none') : t(picker + '-option').and(page.locator(':not([data-path])'))
    await emptyOption.click()
    await t(picker).click()
    await expect(emptyOption).toHaveAttribute('aria-selected', 'true')
    await expect(selected).toHaveText(empty)
    await expect(selected).toBeInViewport({ ratio: 0.99 })
    await search.press('Enter')
    await expect(t(picker + '-value')).toHaveText(empty)
    await t('template-edit').getByRole('button', { name: 'Close', exact: true }).click()
    await expect(t('template-edit')).toBeHidden()
  }

  const chips = t('section').first().getByTestId('chip')
  await chips.first().click()
  await chips.nth(1).click({ modifiers: ['Control'] })
  await expect(t('multi-inspector')).toBeVisible()
  const scene = t('section').filter({ has: t('section-name').getByText('场景', { exact: true }) }).first()
  await scene.getByTestId('tag-input').focus()
  await expect(page.locator('[data-testid=chip][data-selected]')).toHaveCount(0)
  await expect(t('section-inspector')).toBeVisible()
  await expect(t('status-hint')).toHaveAttribute('data-state', 'section')
  const longName = '很长的区块名'.repeat(10)
  await t('section-inspector-name').fill(longName)
  await t('section-inspector-name').press('Enter')
  await t('related-templates').getByTestId('template-row').first().click({ button: 'right' })
  const label = page.getByRole('menuitem', { name: `插入到「${longName}」后面`, exact: true }).locator('span')
  await expect(label).toHaveCSS('text-overflow', 'ellipsis')
  expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await chips.first().click()
  await t('replace-input').fill('red hair, blue eyes')
  await t('replace-input').press('Shift+Enter')
  await expect(t('section-inspector')).toBeVisible()
  await expect(t('status-hint')).toHaveAttribute('data-state', 'section')
  expect(errors).toEqual([])
  console.log('Passed picker, menu and cross-section selection checks')
} finally {
  await browser.close()
}
