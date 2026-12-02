import { expect, test } from '@playwright/test'
import { isolate, resetStore } from './store.mjs'

test.use({ screenshot: 'off' })

test('代理等间隔时重查连接和确认，关窗拦住新请求，重新打开后恢复出图', async ({ context, page, baseURL }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  await isolate(context, baseURL)
  await context.route(/novelai\.net/, (route) => route.request().url().endsWith('/user/subscription')
    ? route.fulfill({ json: { tier: 3, active: true } })
    : route.abort())
  await context.addInitScript(() => {
    window.peApp = {
      setTheme() {}, setLanguage() {}, onBackground() {}, flash() {},
      token: { get: async () => 'pst-test', set: async () => {} },
      aiKeys: { get: async () => '', set: async () => {} },
      unattended: async () => window.hiddenForAgent,
      onBeforeClose(close, cancel) { window.startClose = close; window.cancelClose = cancel },
    }
  })
  await page.goto('/')
  await page.getByTestId('status-bar').waitFor()
  await resetStore(page)
  await page.reload()
  const button = page.getByTestId('gen-button')
  await button.waitFor()
  await page.evaluate(async () => {
    await window.__peImport('/scripts/try-nai-fake.js')
    const { useAi } = await window.__peImport('/src/store/ai.ts')
    const { runAgentTool, useAgentConn } = await window.__peImport('/src/store/agent.ts')
    window.setConnected = (on) => useAi.getState().setAgent({ on, gen: 'confirm' })
    window.isReady = () => useAgentConn.getState().state === 'ready'
    window.agentGenerate = () => runAgentTool('generate', {}).catch((e) => e.message)
    window.setConnected(true)
  })
  await page.waitForFunction(() => window.isReady())
  await button.click()
  await page.getByTestId('gen-image').waitFor()
  await expect(button).not.toHaveAttribute('data-running', '')
  const sent = () => page.evaluate(() => window.__naiRequests.length)
  expect(await sent()).toBe(1)
  await page.clock.install()

  await test.step('间隔里断开又重连，旧调用失效', async () => {
    await page.evaluate(async () => {
      window.hiddenForAgent = true
      window.pendingGen = window.agentGenerate()
      await new Promise((done) => setTimeout(done, 0))
      window.setConnected(false)
      window.setConnected(true)
    })
    await page.waitForFunction(() => window.isReady())
    await page.clock.fastForward(15_000)
    expect(await page.evaluate(() => window.pendingGen)).toContain('stopped accepting')
    expect(await sent()).toBe(1)
  })

  await test.step('后台等待时打开窗口，须重新确认', async () => {
    await button.click()
    await expect.poll(sent).toBe(2)
    await expect(button).not.toHaveAttribute('data-running', '')
    await page.evaluate(async () => {
      window.pendingGen = window.agentGenerate()
      await new Promise((done) => setTimeout(done, 0))
      window.hiddenForAgent = false
    })
    await page.clock.fastForward(15_000)
    await expect(page.getByTestId('gen-confirm-run')).toBeVisible()
    expect(await sent()).toBe(2)
  })

  await test.step('关窗拦住正在等确认的代理、新代理调用和生成按钮', async () => {
    await page.evaluate(() => window.startClose())
    expect(await page.evaluate(() => window.pendingGen)).toContain('already generating')
    expect(await page.evaluate(() => window.agentGenerate())).toContain('already generating')
    await page.evaluate(async () => {
      const { useGen } = await window.__peImport('/src/store/gen.ts')
      const generate = useGen.getState().generate
      useGen.setState({ generate: (...args) => (window.buttonResult = generate(...args)) })
    })
    await button.click()
    expect(await page.evaluate(async () => (await window.buttonResult).error?.kind)).toBe('generating')
    expect(await sent()).toBe(2)
    await page.evaluate(() => window.cancelClose())
    await button.click()
    await expect.poll(sent).toBe(3)
    await expect(button).not.toHaveAttribute('data-running', '')
  })
  await test.step('关窗取消仍在等间隔的调用', async () => {
    await page.evaluate(async () => {
      window.pendingGen = window.agentGenerate()
      await new Promise((done) => setTimeout(done, 0))
      await window.startClose()
    })
    expect(await page.evaluate(() => window.pendingGen)).toContain('already generating')
    await page.clock.fastForward(15_000)
    expect(await sent()).toBe(3)
  })
  expect(errors).toEqual([])
})
