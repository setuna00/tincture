import { chromium, expect } from '@playwright/test'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await isolate(context)
await context.route(/novelai\.net|deepseek\.com|openai\.com|anthropic\.com/, (r) => r.abort())
await context.route('**/api/ai/models', (r) => r.fulfill({ json: { models: [] } }))
// 'ok' accepts every token; 401 rejects it; 'offline' drops the request.
let naiSub = 'ok'
await context.route('https://image.novelai.net/user/subscription', (r) =>
  naiSub === 'offline' ? r.abort() : naiSub === 401 ? r.fulfill({ status: 401, json: { statusCode: 401, message: 'Unauthorized' } }) : r.fulfill({ json: { active: true, tier: 3 } }))
const page = await context.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|deepseek|openai|novelai/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const tid = (id) => page.getByTestId(id)

await page.goto(E2E_URL)
await resetStore(page, { theme })
await page.reload()
await page.waitForSelector('[data-testid=app-rail]', { timeout: 60000 })
await page.evaluate(() => (location.hash = '#/settings'))
await page.waitForSelector('[data-testid=settings-page]')
const setRunning = (on) => page.evaluate(async (on) => (await window.__peImport('/src/store/gen.ts')).useGen.setState({ running: on ? { tabId: 'x', docId: 'x', progress: 0.3 } : null }), on)

await tid('settings-nav-general').click()
await tid('library-change').click()
await page.waitForTimeout(300)
check(await tid('library-apply').isDisabled(), '路径没改：「使用此文件夹」不能点')
check((await tid('library-hint').innerText()).includes('当前内容留在原文件夹，不复制'), `灰字：「…当前内容留在原文件夹，不复制」（${await tid('library-hint').innerText()}）`)
await tid('library-apply').hover({ force: true })
await page.waitForTimeout(800)
check((await page.locator('[data-slot=tooltip-content]').first().innerText()).includes('与当前图库文件夹相同'), '路径没改：悬停写「与当前图库文件夹相同」')
await page.mouse.move(5, 5)
await page.waitForTimeout(300)
await tid('library-input').fill('E:/Other Library')
check(!(await tid('library-apply').isDisabled()), '改了路径：能点')
await setRunning(true)
await page.waitForTimeout(150)
check(await tid('library-apply').isDisabled(), '图片生成中：不能点')
await tid('library-apply').hover({ force: true })
await page.waitForTimeout(800)
check((await page.locator('[data-slot=tooltip-content]').first().innerText()).includes('图片生成中，无法更换图库文件夹'), '悬停写「图片生成中，无法更换图库文件夹」')
await tid('library-input').press('Enter')
await page.waitForTimeout(300)
check((await page.evaluate(() => location.hash)) === '#/settings' && (await tid('library-input').count()) === 1, '图片生成中按 ↵ 也不换（没有重新载入）')
await setRunning(false)
await page.waitForTimeout(150)
check(!(await tid('library-apply').isDisabled()), '生成结束：又能点')
await tid('library-cancel').click()

await tid('settings-nav-ai').click()
await tid('ai-add-service').click()
await page.waitForTimeout(400)
const preset = async () => (await tid('ai-service-preset').innerText()).trim()
const p0 = await preset()
const stored = () => page.evaluate(async () => (await window.__peImport('/src/store/ai.ts')).useAi.getState().services.map((s) => ({ preset: s.preset, key: s.key })))
await tid('ai-service-preset').click()
await page.getByRole('option', { name: 'OpenAI', exact: true }).click()
await page.waitForTimeout(400)
check((await page.locator('[data-sonner-toast]').count()) === 0, '还没填 key 时换预设：不提示')
await tid('ai-service-preset').click()
await page.getByRole('option', { name: p0, exact: true }).click()
await page.waitForTimeout(300)
await tid('ai-service-key').fill('sk-test-1234567890')
await page.waitForTimeout(100)
await tid('ai-service-preset').click()
await page.getByRole('option', { name: 'OpenAI', exact: true }).click()
await page.waitForTimeout(400)
const toastEl = page.locator('[data-sonner-toast]').filter({ hasText: '已清空 API Key' })
check((await toastEl.count()) === 1 && (await tid('ai-service-key').inputValue()) === '', '填了 key 换预设：key 清空，toast「已清空 API Key」')
await toastEl.getByRole('button', { name: '撤销' }).click()
await page.waitForTimeout(400)
const after = await stored()
check((await preset()) === p0 && (await tid('ai-service-key').inputValue()) === 'sk-test-1234567890' && after[0]?.preset !== 'openai' && after[0]?.key === 'sk-test-1234567890', `撤销：回到 ${p0}，恢复原 API Key`)

async function checkCredential(field, original, replacement, label, readSaved) {
  await field.fill(replacement)
  const notice = page.locator('[data-sonner-toast]').filter({ hasText: label })
  await expect(notice).toBeVisible()
  await expect.poll(async () => (await readSaved()) === replacement).toBe(true)
  await notice.getByRole('button', { name: '撤销' }).click()
  await expect.poll(async () => (await field.inputValue()) === original && (await readSaved()) === original).toBe(true)
  await expect(notice).toHaveCount(0)
  check(true, `${label}：撤销后输入框和已保存的值均已恢复`)
}

const apiKey = tid('ai-service-key')
const savedKey = async () => (await stored())[0].key
await checkCredential(apiKey, 'sk-test-1234567890', 'test-replacement', '已更新 API Key', savedKey)
await checkCredential(apiKey, 'sk-test-1234567890', '', '已清空 API Key', savedKey)
await tid('settings-nav-account').click()
const token = tid('set-token')
const savedToken = () => page.evaluate(async () => (await window.__peImport('/src/store/nai.ts')).useNai.getState().token)
await token.fill('pst-test-original')
await expect.poll(async () => (await savedToken()) === 'pst-test-original').toBe(true)
await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
check(true, '首次填写 NAI 令牌：自动保存，无撤销提示')
await checkCredential(token, 'pst-test-original', '', '已清空 NAI 令牌', savedToken)
await checkCredential(token, 'pst-test-original', 'pst-test-replacement', '已更新 NAI 令牌', savedToken)

// Over a working token: the new one is checked first, and only an accepted one replaces it.
const tokenStatus = tid('token-status')
const updated = page.locator('[data-sonner-toast]').filter({ hasText: '已更新 NAI 令牌' })
await expect(tokenStatus).toHaveAttribute('data-state', 'ok')
for (const [sub, value, text] of [[401, 'pst-test-wrong', '未替换原令牌：令牌无效'], ['offline', 'pst-test-offline', '未替换原令牌：网络错误']]) {
  naiSub = sub
  await token.fill(value)
  await expect(tokenStatus).toHaveAttribute('data-state', 'rejected')
  await page.waitForTimeout(700)
  check((await tokenStatus.innerText()) === text && (await savedToken()) === 'pst-test-original' && (await token.inputValue()) === value && (await updated.count()) === 0, `${sub === 401 ? '输错' : '断网'}：不替换原令牌，状态写「${text}」（${await tokenStatus.innerText()}）`)
  check(await tokenStatus.evaluate((el) => el.classList.contains('text-danger')), `${sub === 401 ? '输错' : '断网'}：状态红字`)
  await token.blur()
  await page.waitForTimeout(300)
  check((await savedToken()) === 'pst-test-original', `${sub === 401 ? '输错' : '断网'}：离开输入框也不替换`)
}
check((await page.evaluate(async () => (await window.__peImport('/src/store/nai.ts')).useNai.getState().account.status)) === 'ok', '输错 / 断网后原令牌照旧可用')
naiSub = 'ok'
await token.fill('pst-test-correct')
await expect(updated).toBeVisible()
await expect.poll(savedToken).toBe('pst-test-correct')
await expect(tokenStatus).toHaveAttribute('data-state', 'ok')
check(true, '输对：验证通过后替换，toast「已更新 NAI 令牌」')
check((await tid('token-retry').count()) === 0, '连上了：没有「重试」')

// Network error on the saved token: "Retry" after the status asks NAI again.
naiSub = 'offline'
await page.evaluate(async () => (await window.__peImport('/src/store/nai.ts')).useNai.getState().refresh())
await expect(tokenStatus).toHaveText('无法连接：网络错误')
await expect(tid('token-retry')).toBeVisible()
check((await tid('token-retry').innerText()) === '重试', '网络错误：状态行后面有「重试」')
naiSub = 'ok'
await tid('token-retry').click()
await expect(tokenStatus).toHaveAttribute('data-state', 'ok')
await expect(tid('token-retry')).toHaveCount(0)
check(true, '点「重试」：重新取订阅，连上后「重试」消失')

console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok', 'errors', errors.length ? errors : 'none')
await browser.close()
process.exit(fails.length || errors.length ? 1 : 0)
