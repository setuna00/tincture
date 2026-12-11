// Keep the network abort even with a fake fetch: a mock miss must never reach paid NovelAI endpoints.
import { chromium } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { mkdirSync } from 'node:fs'
import { checkAgentPort, E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const out = process.argv[3] ?? 'e2e/shots'
mkdirSync(out, { recursive: true })
const MCP = new URL('/mcp', E2E_URL)
await checkAgentPort(MCP)

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(ctx)
await ctx.route(/novelai\.net/, (route) => route.abort())
await ctx.addInitScript(() => {
  const real = window.fetch.bind(window)
  let fake = null
  window.__naiRequests = []
  window.__inflight = 0
  window.__maxInflight = 0
  window.__naiFail = 0
  window.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!u.includes('novelai.net')) return real(input, init)
    if (!fake) {
      const mine = window.fetch
      fake = import('/scripts/try-nai-fake.js').then(() => {
        const theirs = window.fetch
        window.fetch = mine
        return theirs
      })
    }
    const f = await fake
    if (!/generate-image|upscale|augment-image|encode-vibe/.test(u)) return f(input, init)
    window.__inflight++
    window.__maxInflight = Math.max(window.__maxInflight, window.__inflight)
    const done = () => window.__inflight--
    if (window.__naiFail) {
      const status = window.__naiFail
      window.__naiFail = 0
      await new Promise((r) => setTimeout(r, 300))
      done()
      return new Response(JSON.stringify({ statusCode: status, message: status === 402 ? 'Not enough Anlas' : 'Too many requests' }), { status })
    }
    const res = await f(input, init)
    if (u.endsWith('/encode-vibe') && window.__holdNextEncode) {
      window.__holdNextEncode = false
      await new Promise((resolve) => { window.__releaseEncode = resolve })
    }
    if (!res.body) return done(), res
    // Count a request as busy until its stream ends, or overlapping paid requests can escape detection.
    const body = res.body.pipeThrough(new TransformStream({ flush: done }))
    return new Response(body, { status: res.status, headers: res.headers })
  }
})
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/novelai\.net|Failed to load resource|503|Service Unavailable/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const tid = (id) => page.getByTestId(id)
const sent = () => page.evaluate(() => window.__naiRequests.filter((r) => r.url === 'ai/generate-image-stream').length)
const encodes = () => page.evaluate(() => window.__naiRequests.filter((r) => r.url === 'ai/encode-vibe').length)
const idle = () => page.waitForFunction(() => !document.querySelector('[data-testid=gen-button][data-running]'), null, { timeout: 30000 })
const store = (path) => `(await window.__peImport('${path}'))`
const setAgent = (patch) => page.evaluate(`(async () => ${store('/src/store/ai.ts')}.useAi.getState().setAgent(${JSON.stringify(patch)}))()`)
async function checkAgentEnter(box, label) {
  // Wait past the ordinary keyboard guard to test the initial focus itself.
  await page.waitForTimeout(400)
  check(await box.evaluate((el) => el === document.activeElement), `${label}：打开时焦点在确认层`)
  const count = () => page.evaluate(() => window.__naiRequests.length)
  const before = await count()
  await page.keyboard.press('Enter')
  const open = box.and(page.locator('[data-state="open"]'))
  check(await open.isVisible() && await count() === before, `${label}：按回车后仍等待确认，请求数不变`)
}
const shot = async (loc, name) => {
  await loc.screenshot({ path: `${out}/${name}-${theme}.png` })
  console.log('shot', `${out}/${name}-${theme}.png`)
}

async function open({ token = 'pst-test', prefs = {} } = {}) {
  await page.goto(E2E_URL)
  await resetStore(page, { theme, prefs: { historyOpen: true, ...prefs }, nai: token ? { state: { token }, version: 1 } : undefined })
  await page.reload()
  await page.waitForSelector('[data-testid=export-panel]', { timeout: 60000 })
  if (token) await page.waitForSelector('[data-testid=account-status][data-state=ok]')
  await page.addStyleTag({ content: '[data-sonner-toaster]{visibility:hidden!important}' })
  await setAgent({ on: true })
  await page.evaluate(`(async () => { ${store('/src/store/agent.ts')}.AGENT_GEN.gapMs = 0 })()`)
  await page.waitForFunction(async () => (await fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status !== 503, null, { timeout: 10000 })
}
async function connect(name = 'e2e-agent') {
  const c = new Client({ name, version: '1.0.0' })
  await c.connect(new StreamableHTTPClientTransport(MCP))
  return c
}
const call = async (c, name, args = {}) => {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120000 })
  return { error: !!r.isError, text: r.content.filter((x) => x.type === 'text').map((x) => x.text).join(''), images: r.content.filter((x) => x.type === 'image') }
}
const priceOf = (t) => JSON.parse(t.split('## Price of the next generate')[1].split('```json')[1].split('```')[0])
const jpegSize = (b64) =>
  page.evaluate(async (d) => {
    const img = new Image()
    img.src = `data:image/jpeg;base64,${d}`
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  }, b64)

await open()
const c = await connect()
const tools = (await c.listTools()).tools
const gen = tools.find((t) => t.name === 'generate')
check(!!gen && Object.keys(gen.inputSchema.properties ?? {}).join() === 'tab,max_anlas', 'generate 只收 tab、max_anlas')

await page.evaluate(`(async () => ${store('/src/lib/settings-nav.ts')}.openSettings('ai'))()`)
const section = tid('agent-settings')
await section.waitFor()
await section.scrollIntoViewIfNeeded()
check((await tid('agent-gen').innerText()).includes('每次确认') && (await section.innerText()).includes('先确认再生成，0 Anlas 时也确认'), '设置：「出图时」默认每次确认 + 灰字')
check((await tid('agent-gen-hidden').getAttribute('data-open')) === '' && (await tid('agent-gen-hidden').innerText()) === '后台模式下窗口隐藏时直接生成，可能花费 Anlas', '每次确认：补充「后台模式下窗口隐藏时直接生成，可能花费 Anlas」')
check((await tid('agent-mode-hidden').getAttribute('data-open')) === '' && (await tid('agent-mode-hidden').innerText()) === '后台模式下窗口隐藏时直接应用，可撤销', '先预览：补充「后台模式下窗口隐藏时直接应用，可撤销」')
await page.mouse.move(2, 890)
await page.waitForTimeout(300)
await shot(section, 'agent-gen-settings')
await tid('agent-gen').getByText('直接出图', { exact: true }).click()
check((await section.innerText()).includes('直接生成，可能花费 Anlas'), '切到直接出图：灰字换成「直接生成，可能花费 Anlas」')
check((await tid('agent-gen-hidden').getAttribute('data-open')) === null, '直接出图：窗口隐藏那句收起')
await tid('agent-mode').getByText('直接应用', { exact: true }).click()
check((await tid('agent-mode-hidden').getAttribute('data-open')) === null, '直接应用：窗口隐藏那句收起')
await tid('agent-mode').getByText('先预览', { exact: true }).click()
await tid('agent-gen').getByText('每次确认', { exact: true }).click()
await tid('agent-on').click()
await page.waitForTimeout(300)
check((await tid('agent-sub').getAttribute('data-off')) === '' && (await tid('agent-sub').evaluate((el) => el.inert)), '开关关着：「出图时」跟着变淡、点不了')
await page.mouse.move(2, 890)
await shot(section, 'agent-gen-settings-off')
await tid('agent-on').click()
await page.waitForFunction(async () => (await fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status !== 503, null, { timeout: 10000 })

await page.evaluate(`(async () => ${store('/src/store/nai.ts')}.useNai.getState().set({ confirmSpend: false }))()`)
await page.evaluate(`(async () => ${store('/src/store/prefs.ts')}.usePrefs.getState().set({ rightTab: 'copy' }))()`)
const tabs = JSON.parse((await call(c, 'get_editor_state')).text).tabs
const target = tabs.find((t) => !t.active) ?? tabs[0]
check(/settings/.test(await page.evaluate(() => location.hash)), `开始时在设置页（${await page.evaluate(() => location.hash)}）`)
const n0 = await sent()
const free = priceOf((await call(c, 'read_document', { tab: target.tab })).text)
check(free.anlas === 0 && free.images === 1 && !free.generation_not_free, `read_document 报价：免费（${JSON.stringify(free)}）`)
const pending = call(c, 'generate', { tab: target.tab, max_anlas: 0 })
await tid('gen-confirm').waitFor({ timeout: 10000 })
const pop = tid('gen-confirm')
check((await pop.getAttribute('data-agent')) === '' && (await pop.innerText()).startsWith('AI 代理请求生成'), `气泡：「AI 代理请求生成」（${(await pop.innerText()).split('\n')[0]}）`)
check((await pop.innerText()).includes('将按当前 prompt 和参数生成图片') && (await tid('gen-confirm-price').innerText()).trim() === '0', '气泡：同一句说明，价格 0 照常显示')
check((await page.evaluate(() => location.hash.replace(/^#\/?/, ''))) === '' && (await tid('export-panel').getAttribute('data-tab')) === 'gen', '切到编辑器 + 右栏「图片生成」')
check(await page.evaluate(`(async () => ${store('/src/store/tabs.ts')}.useTabs.getState().activeId === ${JSON.stringify(target.tab)})()`), `切到那个 tab（${target.title}）`)
check((await sent()) === n0, '弹气泡时还没发请求')
const c2 = await connect('e2e-agent-2')
const second = await call(c2, 'generate', { tab: target.tab })
check(second.error && /already asking the user to confirm/.test(second.text), `问着的时候再调一次：立刻拒绝（${second.text.slice(0, 60)}）`)
await page.mouse.move(2, 890)
await page.waitForTimeout(300)
const box = await pop.boundingBox()
const btn = await tid('gen-button').boundingBox()
await page.screenshot({
  path: `${out}/agent-gen-confirm-${theme}.png`,
  clip: { x: Math.min(box.x, btn.x) - 16, y: box.y - 16, width: Math.max(box.x + box.width, btn.x + btn.width) - Math.min(box.x, btn.x) + 32, height: btn.y + btn.height - box.y + 32 },
})
console.log('shot', `${out}/agent-gen-confirm-${theme}.png`)
await checkAgentEnter(pop, '代理气泡')
await tid('gen-confirm-run').click()
const done = await pending
const res = JSON.parse(done.text)
await idle()
const seedShown = Number(await tid('gen-image').getAttribute('data-seed'))
check(!done.error && res.tab === target.tab && typeof res.version === 'number', `点了生成：代理拿到 tab、版本 v${res.version}`)
check(res.images.length === 1 && res.images[0].seed === seedShown && res.images[0].width === 832 && res.images[0].height === 1216, `seed ${res.images[0]?.seed} = 历史里那张的 ${seedShown}，尺寸 832×1216`)
check(res.anlas_spent === 0 && typeof res.anlas_left === 'number', `花了 ${res.anlas_spent}，剩 ${res.anlas_left}`)
const [w, h] = done.images.length ? await jpegSize(done.images[0].data) : [0, 0]
check(done.images.length === 1 && done.images[0].mimeType === 'image/jpeg' && h === 768 && w === 525, `一张 JPEG，长边 768（${w}×${h}）`)
check((await sent()) === n0 + 1, '发了 1 个请求')

for (const how of ['cancel', 'escape']) {
  await pop.waitFor({ state: 'hidden' })
  const n1 = await sent()
  const p = call(c, 'generate')
  await tid('gen-confirm').waitFor({ timeout: 10000 })
  if (how === 'cancel') await tid('gen-confirm-cancel').click()
  else await page.keyboard.press('Escape')
  const r = await p
  check(!r.error && /did not confirm/.test(JSON.parse(r.text).note) && (await sent()) === n1, `${how} 关掉：回「没有确认」，没发请求`)
}

await setAgent({ gen: 'direct' })
await tid('gen-button').click()
await page.waitForSelector('[data-testid=gen-button][data-running]')
const t0 = Date.now()
const busy = await call(c, 'generate')
check(busy.error && /already generating/.test(busy.text) && Date.now() - t0 < 3000, `正在出图时调：立刻回 busy（${Date.now() - t0}ms）`)
await idle()

await tid('params-button').click()
await tid('set-count-seg').getByText('2', { exact: true }).click()
await tid('params-button').click()
await page.waitForTimeout(500)
const price = Number((await tid('gen-price').innerText()).trim())
const n2 = await sent()
const pd = call(c, 'generate')
await page.waitForSelector('[data-testid=gen-button][data-running]', { timeout: 10000 })
check((await tid('gen-confirm').count()) === 0, '直接出图：不弹气泡')
const direct = await pd
const dres = JSON.parse(direct.text)
check(!direct.error && dres.images.length === 2 && direct.images.length === 2 && (await sent()) === n2 + 1, `直接出图：一个请求出 2 张，代理拿到 2 张图`)
check(price > 0 && dres.anlas_spent === price, `花的 Anlas = 底栏价格 ${price}（${dres.anlas_spent}）`)
await idle()
const quoted = priceOf((await call(c, 'read_document')).text)
check(quoted.anlas === price && quoted.images === 2 && quoted.generation_not_free?.join() === '2 images: only the first is free.', `read_document 报价 = 底栏价格（${JSON.stringify(quoted)}）`)
const n3 = await sent()
const over = await call(c, 'generate', { max_anlas: price - 1 })
check(over.error && over.text.startsWith(`Not sent: this generation costs ${price} Anlas, over max_anlas ${price - 1}.`) && (await sent()) === n3, `超过 max_anlas：不发请求、回价格（${over.text.split('\n')[0]}）`)
const badMax = await call(c, 'generate', { max_anlas: '0' })
check(badMax.error && /Invalid generate arguments/.test(badMax.text) && (await sent()) === n3, `max_anlas 不是整数：拒绝（${badMax.text.slice(0, 50)}）`)
const atCap = await call(c, 'generate', { max_anlas: price })
check(!atCap.error && JSON.parse(atCap.text).anlas_spent === price && (await sent()) === n3 + 1, '价格 = max_anlas：照常出图')
await idle()

for (const [status, re] of [[402, /Not enough Anlas \(402\)/], [429, /\(429\)/]]) {
  await page.evaluate((s) => (window.__naiFail = s), status)
  const r = await call(c, 'generate')
  check(r.error && re.test(r.text) && r.images.length === 0, `${status}：${r.text.slice(0, 70)}`)
  await idle()
}

await setAgent({ gen: 'confirm', mode: 'direct' })
await page.evaluate(`(async () => ${store('/src/store/nai.ts')}.useNai.getState().set({ confirmSpend: true }))()`)
await tid('gen-button').click()
await pop.waitFor()
check(await tid('gen-confirm-run').evaluate((el) => el === document.activeElement), '手动点击生成：确认气泡聚焦「生成」')
const replacement = call(c, 'generate')
await pop.and(page.locator('[data-agent]')).waitFor()
await checkAgentEnter(pop, '代理接替已打开的手动确认')
await tid('gen-confirm-cancel').click()
const cancelled = await replacement
check(!cancelled.error && JSON.parse(cancelled.text).generated === 0, '已取消接替手动确认的代理请求')
await pop.waitFor({ state: 'hidden' })
const n4 = await sent()
const overAsk = await call(c, 'generate', { max_anlas: 0 })
check(overAsk.error && /^Not sent/.test(overAsk.text) && (await tid('gen-confirm').count()) === 0 && (await sent()) === n4, '每次确认 + 超过 max_anlas：不问用户、不发请求')

const setModel = (model) => call(c, 'edit_document', { tab: target.tab, reply: { $schema: 'pe-doc-ai/2', settings: { model } } })
const addVibe = () => call(c, 'edit_references', { tab: target.tab, ops: [{ op: 'add_vibe', image_id: res.images[0].id, strength: 0.4 }] })
check(!(await setModel('v5-full')).error, '准备 V5 Full 文档')
const rejected = await addVibe()
check(rejected.error && /Switch the model to V4\.5 first/.test(rejected.text), 'V5 拒绝添加 Vibe，并提示先切换模型')
check(!(await setModel('v45-full')).error, '切换至 V4.5 Full')
await setAgent({ mode: 'preview' })
const beforeEdit = await sent()
const edit = addVibe()
const dialog = tid('confirm-dialog')
await dialog.waitFor()
await shot(dialog, 'edit-references-preview')
await tid('confirm-ok').click()
const added = await edit
check(!added.error && JSON.parse(added.text).references.cost.encodeCount === 1, '应用参考图预览：下次生成需编码 1 张')
await tid('box-refs').getByTestId('refs-vibe').getByTestId('ref-tile').waitFor()
await page.evaluate(`(async () => ${store('/src/store/prefs.ts')}.usePrefs.getState().set({ assistW: 520 }))()`)
await page.setViewportSize({ width: 1100, height: 900 })
await page.waitForTimeout(500)
const pn = call(c, 'generate')
await tid('confirm-dialog').waitFor({ timeout: 10000 })
check((await tid('confirm-dialog').innerText()).includes('AI 代理请求生成') && (await tid('gen-confirm').count()) === 0, '右栏放不下：弹确认框「AI 代理请求生成」')
const encodeLine = '含编码 1 张 Vibe'
check((await dialog.innerText()).split('\n').includes(encodeLine), '备用确认框直接显示待编码张数')
await shot(dialog, 'vibe-gen-dialog')
await tid('confirm-cancel').click()
const narrow = await pn
check(!narrow.error && /did not confirm/.test(narrow.text), '确认框取消：回「没有确认」')
await page.setViewportSize({ width: 1440, height: 900 })
await tid('gen-button').waitFor()

const withVibe = call(c, 'generate', { tab: target.tab })
await pop.waitFor()
check((await pop.innerText()).split('\n').includes(encodeLine), '确认气泡直接显示待编码张数')
await shot(pop, 'vibe-gen-bubble')
check(await encodes() === 0 && await sent() === beforeEdit, '添加、预览、取消及等待确认均未发出编码或生成请求')
const start = await page.evaluate(() => window.__naiRequests.length)
await page.evaluate(() => { window.__holdNextEncode = true })
await tid('gen-confirm-run').click()
await page.waitForFunction(() => !!window.__releaseEncode)
try {
  const blocked = await page.evaluate(async (tab) => {
    const { useGen } = await window.__peImport('/src/store/gen.ts')
    return (await useGen.getState().generate(tab)).error?.kind
  }, target.tab)
  check(blocked === 'generating' && await encodes() === 1 && await sent() === beforeEdit, 'Vibe 编码在途：手动生成返回 busy，未发送第二个请求')
  check(await page.evaluate(() => window.__inflight === 1 && window.__maxInflight === 1), '在途编码计入扣点请求，最大并发为 1')
} finally {
  await page.evaluate(() => window.__releaseEncode())
}
check(!(await withVibe).error, '确认后生成成功')
const requests = await page.evaluate((i) => window.__naiRequests.slice(i), start)
check(requests.map((r) => r.url).join() === 'ai/encode-vibe,ai/generate-image-stream', '确认后先编码一次，再生成一次')
const params = requests.at(-1)?.req.parameters
const cached = params?.reference_image_multiple_cached
check(cached?.length === 1 && cached[0].data === 'ref_multiple_0' && !!cached[0].cache_secret_key && params.reference_strength_multiple?.join() === '0.4', '生成请求含该 Vibe 的缓存键和强度 0.4')

const again = call(c, 'generate', { tab: target.tab })
await pop.waitFor()
check(!(await pop.innerText()).includes('含编码'), '命中缓存后确认气泡不再提示编码')
await tid('gen-confirm-run').click()
check(!(await again).error && await encodes() === 1 && await sent() === beforeEdit + 2, '再次生成沿用编码，两次生成只编码一次')
const reused = await page.evaluate(() => window.__naiRequests.at(-1)?.req.parameters.reference_image_multiple_cached)
check(!!cached?.[0]?.cache_secret_key && reused?.[0]?.cache_secret_key === cached[0].cache_secret_key, '第二次生成仍携带同一 Vibe 缓存键')

await page.setViewportSize({ width: 1100, height: 900 })
await tid('gen-button').waitFor({ state: 'hidden' })
const narrowBefore = await sent()
const narrowRun = call(c, 'generate', { tab: target.tab })
await dialog.waitFor()
await checkAgentEnter(dialog, '代理弹窗')
await tid('confirm-ok').click()
check(!(await narrowRun).error && await sent() === narrowBefore + 1, '代理弹窗：点击生成才发送一次请求')
await page.setViewportSize({ width: 1440, height: 900 })

check((await page.evaluate(() => window.__maxInflight)) === 1, `全程同一时间最多 1 个出图请求（${await page.evaluate(() => window.__maxInflight)}）`)
await c.close()
await c2.close()

await open()
const partialClient = await connect()
await setAgent({ gen: 'direct' })
await tid('params-button').click()
await tid('set-count-seg').getByText('2', { exact: true }).click()
await tid('params-button').click()
await page.evaluate(() => { window.__naiFailSample = { index: 1, message: 'sample rejected by fake NAI' } })
const partial = await call(partialClient, 'generate')
const report = JSON.parse(partial.text)
const batch = await page.evaluate(() => window.__naiRequests.filter((r) => r.url === 'ai/generate-image-stream'))
check(batch.length === 1 && batch[0].req.parameters.n_samples === 2, '部分成功：两张图只发一次请求')
const saved = report.images[0]
const returnedSize = partial.images.length ? await jpegSize(partial.images[0].data) : []
check(!partial.error && partial.images.length === 1 && partial.images[0].mimeType === 'image/jpeg' &&
  Math.max(...returnedSize) === 768 && report.images.length === 1 && saved.seed === batch[0]?.req.parameters.seed &&
  report.error?.includes('image 2: sample rejected by fake NAI'), 'MCP 同时返回首张图、对应 seed 和第二张的失败原因')
await partialClient.close()
await page.evaluate(async () => {
  await (await window.__peImport('/src/store/storage.ts')).settleWrites()
  if (!(await fetch('/api/test/reopen', { method: 'POST' })).ok) throw new Error('Test library reopen failed')
})
await page.reload()
await tid('page-gallery').click()
await tid('gallery-cell').first().waitFor()
const gallery = await page.evaluate(async () => {
  const { useGallery } = await window.__peImport('/src/store/gallery.ts')
  return useGallery.getState().images.map(({ id, seed, index }) => ({ id, seed, index }))
})
check(gallery.length === 1 && gallery[0].id === saved?.id && gallery[0].seed === saved.seed && gallery[0].index === 0, '重开图库后只有 MCP 返回的成功图片')

await open({ token: '' })
const c3 = await connect()
const nt = await call(c3, 'generate')
check(nt.error && /No NovelAI token/.test(nt.text) && (await tid('gen-confirm').count()) === 0, `没令牌：${nt.text.slice(0, 60)}`)
await c3.close()

console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok', 'errors', errors.length ? errors : 'none')
await browser.close()
process.exit(fails.length || errors.length ? 1 : 0)
