import { chromium, expect } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { GOOD_KEY, startFakeAi } from './fake-ai.mjs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

export async function englishAi(browser, checked) {
  mkdirSync('e2e/shots', { recursive: true })
  const fake = await startFakeAi()
  try {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 })
      await isolate(context, E2E_URL, { lang: 'en' })
      await context.route(/novelai\.net/, (route) => route.abort())
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      const T = (id) => page.getByTestId(id)
      const region = async (name, loc, screenshot = true) => {
        await page.mouse.move(1430, 990)
        await page.waitForTimeout(250)
        const text = await loc.evaluate((el) => [el.innerText, ...[el, ...el.querySelectorAll('*')].filter((n) => n.getClientRects().length).flatMap((n) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => n.getAttribute(a) ?? ''))].join('\n'))
        expect(text, `${name}: ${text}`).not.toMatch(/\p{Script=Han}/u)
        checked(`${theme}: ${name} has no untranslated Chinese`)
        if (screenshot) await loc.screenshot({ path: `e2e/shots/en-b5-after-${name}-${theme}.png` })
      }
      const language = (lang) => page.evaluate(async (lang) => (await window.__peImport('/src/i18n.ts')).setLang(lang), lang)
      try {
        await page.goto(E2E_URL)
        await resetStore(page, { theme, seed: 'none', prefs: { uiLang: 'en' } })
        await page.reload()
        await expect(T('rail-ai')).toBeVisible()
        await page.evaluate(async () => {
          const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
          const { newBlankDoc } = await window.__peImport('/src/store/new-doc.ts')
          const { parsePrompt, toChip } = await window.__peImport('/src/lib/nai.ts')
          const { makeSection } = await window.__peImport('/src/store/doc.ts')
          const doc = newBlankDoc()
          doc.meta.title = 'Evening study'
          doc.base.prompt = [makeSection('Scene', parsePrompt('day, blue sky, outdoors').map(toChip), 'teal')]
          getDocStore(useTabs.getState().activeId).getState().replaceDoc(doc)
        })
        await T('rail-ai').click()
        await expect(T('ai-chat-no-service')).toBeVisible()
        await region('no-service', T('ai-chat-card'))
        await language('zh')
        await expect(T('ai-chat')).toHaveAttribute('aria-label', '问 AI')
        await language('en')
        await expect(T('ai-chat')).toHaveAttribute('aria-label', 'Ask AI')
        checked(`${theme}: open chat switches languages without reload`)
        await page.evaluate(async ({ url, key }) => {
          const { useAi } = await window.__peImport('/src/store/ai.ts')
          useAi.getState().saveService({ id: 'en_fake', preset: 'custom', url, model: 'fake-model', key })
          useAi.getState().setCurrent('en_fake')
          useAi.getState().saveRule({ id: 'en_rule', name: 'Keep artists', body: 'Keep artist tags.', on: true })
        }, { url: fake.url, key: GOOD_KEY })
        await expect(T('ai-chat-empty')).toBeVisible()
        await region('empty', T('ai-chat-card'))
        await T('ai-chat-mode-chat').click()
        fake.reply({ text: 'The tags describe an outdoor scene in daylight.' })
        await T('ai-chat-input').fill('What does this prompt describe?')
        await T('ai-chat-input').press('Enter')
        await expect(T('ai-chat-ai')).toHaveCount(1)
        await expect(T('ai-chat-streaming')).toHaveCount(0)
        await region('conversation', T('ai-chat-card'))
        await T('ai-chat-mode-edit').click()
        const id = await page.evaluate(async () => {
          const { useTabs, getDocStore } = await window.__peImport('/src/store/tabs.ts')
          return getDocStore(useTabs.getState().activeId).getState().doc.base.prompt[0].id
        })
        fake.reply({ text: 'Changed the lighting.\n\n```json\n' + JSON.stringify({ $schema: 'pe-doc-ai/2', comment: 'A warm evening scene.', prompt: [{ id, tags: ['1.4::day::', 'outdoors', 'sunset'] }] }) + '\n```' })
        await T('ai-chat-input').fill('Change the lighting')
        await T('ai-chat-input').press('Enter')
        await expect(T('ai-change-card')).toHaveCount(1)
        await expect(T('ai-chat-streaming')).toHaveCount(0)
        await expect(T('ai-change-card')).toContainText('1 change')
        await region('change-card', T('ai-chat-card'))
        for (const menu of ['history', 'model', 'more', 'rules']) {
          await T(`ai-chat-${menu}`).click()
          await region(`${menu}-menu`, T(`ai-chat-${menu}-menu`), false)
          await page.keyboard.press('Escape')
          await expect(T(`ai-chat-${menu}-menu`)).toBeHidden()
          await page.waitForTimeout(200)
        }
        await language('zh')
        await expect(T('ai-change-card')).toContainText('修改 1 处')
        await language('en')
        await expect(T('ai-change-card')).toContainText('1 change')
        await T('ai-chat-card-preview').click()
        await expect(T('ai-import')).toBeVisible()
        await region('preview', T('ai-import'))
        const added = T('ai-import').locator('[data-testid="ai-chip"][data-mk="add"]').first()
        await added.click({ button: 'right' })
        await expect(T('ai-reject')).toHaveText('Do not add')
        await region('reject-menu', T('ai-reject-menu'))
        await T('ai-reject').click()
        await added.click({ button: 'right' })
        await expect(T('ai-reject-menu')).toContainText('Restore addition')
        await region('restore-menu', T('ai-reject-menu'), false)
        await T('ai-reject-reason').click()
        await region('reason', T('ai-reason'))
        await T('ai-reason-input').fill('Keep the current lighting')
        await T('ai-reason-ok').click()
        await expect(T('ai-reason')).toBeHidden()
        await page.waitForTimeout(250)
        await T('ai-import').getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(T('ai-import')).toBeHidden()
        await page.evaluate(async () => (await window.__peImport('/src/store/ai-import.ts')).openAiPaste())
        await region('paste', T('ai-paste'))
        await page.keyboard.press('Escape')
        const examples = await page.evaluate(async () => {
          const { exampleLists } = await window.__peImport('/src/lib/lists.ts')
          const list = exampleLists()[0]
          await (await window.__peImport('/src/i18n.ts')).setLang('zh')
          return { saved: list, chinese: exampleLists()[0].name }
        })
        expect(JSON.stringify(examples.saved)).not.toMatch(/\p{Script=Han}/u)
        expect(examples.chinese).toBe('樱花场景')
        checked(`${theme}: examples follow creation language; existing names stay intact`)
        await language('en')
        await page.evaluate(async () => (await window.__peImport('/src/store/ai.ts')).useAi.getState().setAgent({ on: true }))
        await expect.poll(() => page.evaluate(async () => (await window.__peImport('/src/store/agent.ts')).useAgentConn.getState().state)).toBe('ready')
        const client = new Client({ name: 'en-ai', version: '1' })
        await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', E2E_URL)))
        try {
          await expect.poll(async () => (await client.listPrompts()).prompts[0].title).toBe('Check spelling')
          const prompts = (await client.listPrompts()).prompts
          expect(JSON.stringify(prompts)).not.toMatch(/\p{Script=Han}/u)
          expect(JSON.stringify(await client.listTools())).not.toMatch(/\p{Script=Han}/u)
          const p = await client.getPrompt({ name: 'check_spelling' })
          expect(JSON.stringify(p)).not.toMatch(/\p{Script=Han}/u)
          await language('zh')
          await expect.poll(async () => (await client.listPrompts()).prompts[0].title).toBe('核对写法')
          checked(`${theme}: MCP titles, descriptions and request names follow language changes`)
        } finally { await client.close() }
        expect(errors).toEqual([])
        checked(`${theme}: no console errors`)
      } finally { await context.close() }
    }
  } finally { await fake.close() }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch()
  let checks = 0
  try { await englishAi(browser, (s) => { checks++; console.log('ok ', s) }) }
  finally { await browser.close() }
  console.log(`${checks} checks passed`)
}
