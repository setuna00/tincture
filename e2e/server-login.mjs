// Server mode login (Docker): boot login screen, wrong password, login, "Log out" in Settings, the leave prompt during generation, the login rate limit.
// Needs a test server in server mode with a password, e.g. (PowerShell):
//   $env:PE_SERVER='1'; $env:PE_PASSWORD='e2e-pass'; node scripts/dev.mjs --test --port 5342
// then: E2E_PORT=5342 node e2e/server-login.mjs [light|dark] [shots-dir]
// The rate-limit step runs last: it locks logins from 127.0.0.1 on that server for 15 minutes.
import { chromium } from '@playwright/test'
import path from 'node:path'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const shots = process.argv[3]
const PASSWORD = process.env.PE_PASSWORD ?? 'e2e-pass'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme })
await isolate(context)
await context.route(/novelai\.net|deepseek\.com|openai\.com|anthropic\.com|donmai\.us/, (r) => r.abort())
const page = await context.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|401|429|donmai/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const tid = (id) => page.getByTestId(id)
const shot = async (locator, name) => shots && (await locator.screenshot({ path: path.join(shots, `${name}-${theme}.png`) }))
const box = (id) => page.locator(`[data-testid=${id}] > div`)

// Before: a 401 bootstrap used to show the "cannot connect" boot screen.
if (shots) {
  await page.route('**/api/bootstrap', (r) => r.abort())
  await page.goto(E2E_URL)
  await tid('boot-error').waitFor()
  await page.waitForTimeout(400)
  await shot(box('boot-error'), 'before-login')
  await page.unroute('**/api/bootstrap')
}

await page.goto(E2E_URL)
await tid('boot-login').waitFor({ timeout: 30000 })
check(await tid('login-password').evaluate((el) => el === document.activeElement), '登录屏：密码框自动聚焦')
check((await tid('login-submit').isDisabled()), '没输密码时「登录」不能点')
await tid('login-password').fill('wrong')
await tid('login-password').press('Enter')
await page.waitForFunction(() => document.querySelector('[data-testid=login-error]')?.textContent === '密码错误')
check(true, '回车提交；密码错：「密码错误」')
check((await tid('login-password').getAttribute('aria-invalid')) === 'true', '密码错：输入框标红')
await page.waitForTimeout(300)
await shot(box('boot-login'), 'after-login-wrong')
await tid('login-password').fill('')
await tid('login-password').fill(PASSWORD)
check((await tid('login-error').getAttribute('aria-hidden')) === 'true', '重新输入后错误提示隐藏')
await page.waitForTimeout(300)
await shot(box('boot-login'), 'after-login')
await tid('login-submit').click()
await page.waitForSelector('[data-testid=app-rail]', { timeout: 60000 })
check(true, '登录后进入程序')
await page.waitForTimeout(400)
check((await tid('boot-login').count()) === 0, '登录屏已淡出移除')

await resetStore(page, { theme })
await page.reload()
await page.waitForSelector('[data-testid=app-rail]', { timeout: 60000 })
check((await tid('boot-login').count()) === 0, '刷新后不用再登录（cookie 还在）')

// Leave prompt: only while generating.
const setRunning = (on) => page.evaluate(async (on) => (await window.__peImport('/src/store/gen.ts')).useGen.setState({ running: on ? { tabId: 'x', docId: 'x', progress: 0.3 } : null }), on)
await page.mouse.click(640, 400) // beforeunload dialogs need a user gesture on the page.
await setRunning(true)
let dialog = null
page.once('dialog', (d) => ((dialog = d.type()), void d.dismiss()))
await page.reload({ timeout: 3000 }).catch(() => {})
await page.waitForTimeout(500)
check(dialog === 'beforeunload', `出图中刷新：弹离开确认（${dialog}）`)
check((await tid('app-rail').count()) === 1, '取消离开后页面还在')
await setRunning(false)
dialog = null
page.once('dialog', (d) => ((dialog = d.type()), void d.dismiss()))
await page.reload()
await page.waitForSelector('[data-testid=app-rail]', { timeout: 60000 })
check(dialog === null, '没在出图：刷新不弹确认')

await page.evaluate(() => (location.hash = '#/settings'))
await page.waitForSelector('[data-testid=settings-page]')
await tid('settings-nav-general').click()
await tid('login-settings').waitFor()
check((await tid('login-settings').innerText()).includes('已登录') && (await tid('log-out').innerText()) === '退出登录', '设置 → 通用：「已登录」「退出登录」')
await tid('login-settings').scrollIntoViewIfNeeded()
await page.waitForTimeout(300)
if (shots) {
  const area = page.locator('[data-testid=general-settings]')
  await shot(area, 'after-settings-logout')
  // Before: the same page without the section.
  await page.addStyleTag({ content: '[data-testid=login-settings]{display:none!important}' })
  await shot(area, 'before-settings-logout')
  await page.addStyleTag({ content: '[data-testid=login-settings]{display:revert!important}' })
}
await tid('log-out').click()
await tid('boot-login').waitFor({ timeout: 30000 })
check(true, '退出登录：回到登录屏')
const status = await page.evaluate(async () => (await fetch('/api/library')).status)
check(status === 401, `退出后 /api 401（${status}）`)

// Rate limit: keep guessing until the server says too many attempts.
let limited = ''
for (let i = 0; i < 12 && !limited; i++) {
  await tid('login-password').fill(`wrong-${i}`)
  await tid('login-password').press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-testid=login-error]')?.getAttribute('aria-hidden') === 'false')
  const text = await tid('login-error').innerText()
  if (text.startsWith('尝试次数过多')) limited = text
}
check(/^尝试次数过多，请 \d+ 分钟后再试$/.test(limited), `限速提示（${limited}）`)
await page.waitForTimeout(300)
await shot(box('boot-login'), 'after-login-limited')

check(errors.length === 0, `console 无报错${errors.length ? `：${errors.join(' | ')}` : ''}`)
await browser.close()
console.log(fails.length ? `\n${fails.length} 项没过` : '\n全部通过')
process.exit(fails.length ? 1 : 0)
