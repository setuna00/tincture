// Server mode (Docker): one page writes at a time. Two browser contexts stand for two devices on the same library:
// the second is held ("Already open in another page"), takes over after the first one's generation and last writes,
// and the first one can take it back. Then a plain-HTTP LAN address (insecure context): hashes and text copy fall
// back, image copy is disabled with a reason.
// Needs a test server in server mode with a password (the LAN address only passes with one), e.g. (PowerShell):
//   $env:PE_SERVER='1'; $env:PE_PASSWORD='e2e-pass'; node scripts/dev.mjs --test --port 5343
// then: E2E_PORT=5343 node e2e/server-lease.mjs [light|dark] [shots-dir]
// The insecure context is real: the page is opened at http://10.0.0.99:<port>/ through a small local proxy that forwards
// to the test server (Chromium sends every request of that origin to the proxy), so isSecureContext is false.
import { chromium } from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { E2E_URL, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const shots = process.argv[3]
const PASSWORD = process.env.PE_PASSWORD ?? 'e2e-pass'
const origin = new URL(E2E_URL)
const LAN = `http://10.0.0.99:${origin.port}/`
const testId = randomUUID().slice(0, 12)

const fails = []
const errors = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const shot = async (locator, name) => {
  if (!shots) return
  const b = await locator.boundingBox()
  await locator.page().screenshot({ path: path.join(shots, `${name}-${theme}.png`), clip: { x: b.x - 24, y: b.y - 20, width: b.width + 48, height: b.height + 40 } })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const proxy = http.createServer((req, res) => {
  const u = new URL(req.url)
  const up = http.request({ host: origin.hostname, port: origin.port, method: req.method, path: u.pathname + u.search, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers)
    r.pipe(res)
  })
  up.on('error', () => res.destroy())
  req.pipe(up)
})
// Playwright's own requests (and WebSockets) tunnel through CONNECT; the Host inside the tunnel stays 10.0.0.99.
proxy.on('connect', (req, socket, head) => {
  const up = net.connect(Number(origin.port), origin.hostname, () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    up.write(head)
    up.pipe(socket)
    socket.pipe(up)
  })
  up.on('error', () => socket.destroy())
  socket.on('error', () => up.destroy())
})
await new Promise((r) => proxy.listen(0, '127.0.0.1', r))
const proxyPort = proxy.address().port

const browser = await chromium.launch()

// Log in once per run: logins are rate-limited per address (10 per 15 minutes). The signed cookie works on any host name.
let sessionValue = null
async function session() {
  if (sessionValue) return sessionValue
  const r = await fetch(new URL('auth/login', E2E_URL), { method: 'POST', headers: { 'content-type': 'application/json', origin: origin.origin }, body: JSON.stringify({ password: PASSWORD }) })
  if (!r.ok) throw new Error(`login ${r.status}`)
  sessionValue = /pe-session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')[1]
  return sessionValue
}

/** A device: its own cookies and storage, the same test library (pe-test cookie) as the others. */
async function device(url = E2E_URL) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: theme,
    ...(url === LAN ? { proxy: { server: `http://127.0.0.1:${proxyPort}` } } : {}),
  })
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'language', { configurable: true, get: () => 'zh-CN' })
    Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['zh-CN'] })
    performance.setResourceTimingBufferSize(10000)
    window.__peImport = (p) => import(performance.getEntriesByType('resource').map((e) => e.name).find((n) => new URL(n).pathname === p) ?? p)
  })
  await context.addCookies([{ name: 'pe-test', value: testId, url: new URL(url).origin }])
  await context.route(/novelai\.net|deepseek\.com|openai\.com|anthropic\.com|donmai\.us/, (r) => r.abort())
  await context.addCookies([{ name: 'pe-session', value: await session(), url: new URL(url).origin }])
  return context
}

function watch(page, name) {
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|409|donmai|ERR_/.test(m.text()) && errors.push(`${name}: ${m.text()}`))
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`))
  return page
}
const app = (page) => page.waitForSelector('[data-testid=app-rail]', { timeout: 60000 })
const held = (page) => page.getByTestId('boot-held').waitFor({ timeout: 30000 })
const box = (page, id) => page.locator(`[data-testid=${id}] > div`)
const mod = (page, p, fn, arg) => page.evaluate(async ({ p, fn, arg }) => new Function('m', 'arg', `return (${fn})(m, arg)`)(await window.__peImport(p), arg), { p, fn: fn.toString(), arg })

const ctxA = await device()
const a = watch(await ctxA.newPage(), 'A')

// Before: the existing notice for a second tab of the same browser (the lease screen reuses its look). Hiding the lease
// probe makes the page take the browser-tab lock path, as on the desktop app.
if (shots) {
  await ctxA.route('**/api/lease', (r) => r.fulfill({ status: 404, body: '{}' }))
  await a.goto(E2E_URL)
  await app(a)
  const tab = await ctxA.newPage()
  await tab.goto(E2E_URL)
  await tab.getByTestId('other-tab').waitFor()
  await tab.waitForTimeout(400)
  await shot(box(tab, 'other-tab'), 'before-lease-held')
  await tab.close()
  await a.close()
  await ctxA.unroute('**/api/lease')
}

const pageA = shots ? watch(await ctxA.newPage(), 'A') : a
await pageA.goto(E2E_URL)
await app(pageA)
await resetStore(pageA, { theme })
await pageA.reload()
await app(pageA)
check(true, 'A：第一个页面直接进入程序')
await pageA.reload()
await app(pageA)
check((await pageA.getByTestId('boot-held').count()) === 0, 'A：刷新后照常进入（同一个标签页接着用租约）')

const ctxB = await device()
const pageB = watch(await ctxB.newPage(), 'B')
await pageB.goto(E2E_URL)
await held(pageB)
check((await pageB.getByTestId('boot-held').innerText()).includes('已在另一个页面中打开'), 'B：已在另一个页面中打开')
check((await pageB.getByTestId('lease-claim').innerText()) === '在此处打开', 'B：按钮「在此处打开」')
await pageB.waitForTimeout(400)
await shot(box(pageB, 'boot-held'), 'after-lease-held')

// Another tab of the same browser is held the same way.
const tabA2 = watch(await ctxA.newPage(), 'A2')
await tabA2.goto(E2E_URL)
await held(tabA2)
check(true, 'A 的第二个标签页：同样是「已在另一个页面中打开」')
await tabA2.close()

// A is generating when B takes over: A finishes, writes the image (slowed to 1.5 s) and a pref, then hands over.
const exportWas = await mod(pageA, '/src/store/prefs.ts', (m) => m.usePrefs.getState().exportOpen)
await mod(pageA, '/src/store/gen.ts', (m) => m.useGen.setState({ running: { tabId: 'x', docId: 'x', progress: 0.5 } }))
let imagePosted = 0
await ctxA.route('**/api/images', async (r) => {
  if (r.request().method() !== 'POST') return r.continue()
  await sleep(1500)
  await r.continue()
  imagePosted = Date.now()
})
const claimed = pageB.waitForResponse((r) => r.url().endsWith('/api/lease/claim')).then((r) => (r.status(), Date.now()))
await pageB.getByTestId('lease-claim').click()
await pageB.waitForFunction(() => document.querySelector('[data-testid=lease-status]')?.textContent === '正在等待另一个页面完成写入')
check(await pageB.getByTestId('lease-claim').isDisabled(), 'B：点了以后按钮不能再点、显示「正在等待另一个页面完成写入」')
await pageB.waitForTimeout(300)
await shot(box(pageB, 'boot-held'), 'after-lease-waiting')
await pageA.waitForTimeout(1200)
check((await pageB.getByTestId('boot-held').count()) === 1, 'A 还在出图：B 一直等')
const IMG = `img_lease_${Date.now()}`
await mod(pageA, '/src/store/storage.ts', async (m, id) => {
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
  m.imageStore.put({ id, tabId: 'imported', batch: 'b', index: 0, createdAt: Date.now(), seed: 1, width: 1, height: 1, model: 'nai-diffusion-4-5-full', mime: 'image/png', size: png.length, doc: { meta: { title: 'lease' } } }, new Blob([png], { type: 'image/png' }))
}, IMG)
await mod(pageA, '/src/store/prefs.ts', (m, v) => m.usePrefs.getState().set({ exportOpen: v }), !exportWas)
await mod(pageA, '/src/store/gen.ts', (m) => m.useGen.setState({ running: null }))
const claimAt = await claimed
await app(pageB)
check(imagePosted > 0 && claimAt >= imagePosted, `B 拿到租约在 A 的图写完之后（图 ${imagePosted ? 'ok' : '没写'}，差 ${claimAt - imagePosted} ms）`)
const listB = await (await ctxB.request.get(new URL('api/images', E2E_URL).href)).json()
check(listB.some((i) => i.id === IMG), 'B：A 出图中的那张图在图库里')
check((await mod(pageB, '/src/store/prefs.ts', (m) => m.usePrefs.getState().exportOpen)) === !exportWas, 'B：A 交出前的最后一次更改已读到')
await held(pageA)
check(true, 'A：交出后变成「已在另一个页面中打开」')

// A takes it back; B (idle) hands over at once.
const t0 = Date.now()
await pageA.getByTestId('lease-claim').click()
await app(pageA)
await held(pageB)
check(Date.now() - t0 < 15000, `A 点「在此处打开」拿回来，B 变成提示（${Date.now() - t0} ms）`)

// Closing the holder's tab frees the lease at once (released on pagehide), without waiting for the grace period.
await pageA.close()
const t1 = Date.now()
await pageB.getByTestId('lease-claim').click()
await app(pageB)
check(Date.now() - t1 < 4000, `A 关掉标签页后 B 立即可以打开（${Date.now() - t1} ms）`)

// Native results in a secure context, to compare with the insecure page.
const natives = await mod(pageB, '/src/lib/hash.ts', async (m) => ({
  sha: await m.sha256Hex('雨夜 · 1girl'),
  bytes: await m.sha256Hex(new Uint8Array([1, 2, 3, 250])),
  hmac: await m.hmacSha256Hex(new Uint8Array(32).fill(7), 'iVBORw0KGgo='),
}))
check(natives.sha === createHash('sha256').update('雨夜 · 1girl').digest('hex'), 'B（安全上下文）：原生哈希和 node:crypto 一致')
async function copyAllText(page) {
  await mod(page, '/src/store/prefs.ts', (m) => m.usePrefs.getState().set({ exportOpen: true }))
  await page.getByTestId('right-tab-copy').click()
  await page.getByTestId('copy-more').click()
  await page.getByTestId('copy-all').click()
  await page.waitForTimeout(300)
}
// Headless Chromium on Windows writes the real system clipboard: capture what would be copied instead of copying.
await pageB.evaluate(() => {
  navigator.clipboard.writeText = async (text) => void (window.__copied = text)
})
await copyAllText(pageB)
const nativeCopied = await pageB.evaluate(() => window.__copied)
check(nativeCopied?.length > 0, 'B：「复制全部文本」走原生剪贴板')

// Plain-HTTP LAN address.
const ctxC = await device(LAN)
const pageC = watch(await ctxC.newPage(), 'C')
await pageC.goto(LAN)
await held(pageC)
await pageC.getByTestId('lease-claim').click()
await app(pageC)
check(true, 'C（http://10.0.0.99）：接管后进入程序')
const ctxInfo = await pageC.evaluate(() => ({ secure: isSecureContext, subtle: !!crypto.subtle, clipboard: !!navigator.clipboard }))
check(!ctxInfo.secure && !ctxInfo.subtle && !ctxInfo.clipboard, `C：不安全上下文，没有 crypto.subtle、navigator.clipboard（${JSON.stringify(ctxInfo)}）`)
const fallback = await mod(pageC, '/src/lib/hash.ts', async (m) => ({
  sha: await m.sha256Hex('雨夜 · 1girl'),
  bytes: await m.sha256Hex(new Uint8Array([1, 2, 3, 250])),
  hmac: await m.hmacSha256Hex(new Uint8Array(32).fill(7), 'iVBORw0KGgo='),
}))
check(JSON.stringify(fallback) === JSON.stringify(natives), 'C：哈希兜底和原生结果一致（SHA-256 文字、字节，HMAC）')
const vibeKey = await mod(pageC, '/src/lib/vibe-file.ts', (m) => m.paramsKey(0.7))
check(vibeKey === (await mod(pageB, '/src/lib/vibe-file.ts', (m) => m.paramsKey(0.7))), 'C：Vibe 的参数键（sha256Text）和安全上下文一致')

await pageC.evaluate(() => {
  // What the browser copies = the selection in the focused element; record it instead of writing the system clipboard.
  const exec = document.execCommand.bind(document)
  document.execCommand = (cmd, ...rest) => {
    if (cmd !== 'copy') return exec(cmd, ...rest)
    const el = document.activeElement
    window.__copied = el instanceof HTMLTextAreaElement ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection())
    return true
  }
})
await copyAllText(pageC)
check(await pageC.getByText('已复制').first().isVisible().catch(() => false), 'C：「复制全部文本」提示已复制')
const fallbackCopied = await pageC.evaluate(() => window.__copied)
check(fallbackCopied === nativeCopied, `C：execCommand 复制的文字和原生剪贴板的一样${fallbackCopied === nativeCopied ? '' : `（${JSON.stringify(fallbackCopied)?.slice(0, 200)} ≠ ${JSON.stringify(nativeCopied).slice(0, 200)}）`}`)
check(await pageC.evaluate(() => document.activeElement?.tagName !== 'TEXTAREA' && !document.querySelector('body > textarea')), 'C：复制用的临时文本框已移除')

await pageC.keyboard.press('Escape')
check(await pageC.getByTestId('copy-nai-image').isDisabled(), 'C：「复制为 NAI 图」置灰')
await pageC.getByTestId('copy-nai-image-tip').hover()
await pageC.getByRole('tooltip').waitFor({ timeout: 5000 })
check((await pageC.getByRole('tooltip').innerText()).includes('通过 HTTP 访问时无法复制图片'), 'C：悬停「通过 HTTP 访问时无法复制图片」')
await pageC.waitForTimeout(400)
const footer = pageC.getByTestId('copy-footer')
const fb = await footer.boundingBox()
if (shots) await pageC.screenshot({ path: path.join(shots, `after-copy-image-http-${theme}.png`), clip: { x: fb.x, y: fb.y - 44, width: fb.width, height: fb.height + 44 } })
// The same footer in a secure context (unchanged) for comparison.
await pageB.getByTestId('lease-claim').waitFor({ timeout: 30000 }).catch(() => {})
await pageB.getByTestId('lease-claim').click()
await app(pageB)
await mod(pageB, '/src/store/prefs.ts', (m) => m.usePrefs.getState().set({ exportOpen: true }))
await pageB.getByTestId('right-tab-copy').click()
await pageB.getByTestId('copy-nai-image').hover()
await pageB.waitForTimeout(600)
check(!(await pageB.getByTestId('copy-nai-image').isDisabled()), 'B（安全上下文）：「复制为 NAI 图」照常可用')
const fbB = await pageB.getByTestId('copy-footer').boundingBox()
if (shots) await pageB.screenshot({ path: path.join(shots, `before-copy-image-http-${theme}.png`), clip: { x: fbB.x, y: fbB.y - 44, width: fbB.width, height: fbB.height + 44 } })

check(errors.length === 0, `没有 console 报错${errors.length ? '：' + errors.join(' | ') : ''}`)
await browser.close()
proxy.close()
console.log(fails.length ? `\n${fails.length} 项失败` : '\n全部通过')
process.exit(fails.length ? 1 : 0)
