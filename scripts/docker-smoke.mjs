// Docker smoke test: start the image with a fresh volume, open the page, bootstrap, write an image, restart, and read it back;
// one page writing at a time (the lease: a second page is held, takes over after the first one's last write);
// then the login: a second container with PE_PASSWORD (401 without the cookie, login, wrong-password rate limit, logout),
// and PE_ALLOWED_HOSTS without a password refusing to start.
// Usage: node scripts/docker-smoke.mjs [--build] [--image <tag>] [--prefix <name>]
//   --build   builds the image first (and removes it afterwards); otherwise --image must already exist.
//   --prefix  names the container, volume and built image (default tincture-smoke).
// The port is published on 127.0.0.1 only, at a free port Docker picks. No windows open; everything is removed at the end.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import http from 'node:http'

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at >= 0 ? argv[at + 1] : fallback
}
const prefix = flag('prefix', 'tincture-smoke')
const build = argv.includes('--build')
const image = flag('image', `${prefix}:local`)
const run = `${prefix}-${randomBytes(3).toString('hex')}`
const authRun = `${run}-auth`
const PASSWORD = `smoke-${randomBytes(6).toString('hex')}`

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
let failed = 0
const check = (ok, what) => {
  console.log(`${ok ? '✓' : '✗'} ${what}`)
  if (!ok) failed++
}

/** Same framing as the page's image upload (server/app.ts parseFramed). */
function framed(meta, doc, bytes) {
  const part = (s) => {
    const b = Buffer.from(s, 'utf8')
    const n = Buffer.alloc(4)
    n.writeUInt32BE(b.length)
    return Buffer.concat([n, b])
  }
  return Buffer.concat([part(JSON.stringify(meta)), part(JSON.stringify(doc)), bytes])
}
// 1×1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

/** fetch() cannot override Host, so the Host allowlist is checked with http.request. */
const statusWithHost = (base, host) =>
  new Promise((resolve, reject) => http.get(`${base}/api/library`, { headers: { host } }, (r) => (r.resume(), resolve(r.statusCode))).on('error', reject))

/** Docker picks a new free port on every start, so look it up again after a restart. */
const baseOf = (name = run) => `http://127.0.0.1:${docker('port', name, '4520/tcp').split('\n')[0].split(':').pop()}`

async function waitFor(base, what, deadline = Date.now() + 60_000, name = run) {
  for (;;) {
    try {
      const r = await fetch(`${base}/`)
      if (r.ok) return r
    } catch {
    }
    if (Date.now() > deadline) throw new Error(`${what}：60 秒内没有起来\n${docker('logs', name)}`)
    await new Promise((r) => setTimeout(r, 300))
  }
}

async function main() {
  if (build) {
    const t = Date.now()
    execFileSync('docker', ['build', '-t', image, '.'], { stdio: 'inherit' })
    console.log(`构建 ${((Date.now() - t) / 1000).toFixed(0)} 秒`)
  }
  console.log(`镜像 ${image}  ${(Number(docker('image', 'inspect', '-f', '{{.Size}}', image)) / 1024 / 1024).toFixed(0)} MB（未压缩）`)
  docker('volume', 'create', run)
  docker('run', '-d', '--name', run, '-v', `${run}:/data`, '-p', '127.0.0.1::4520', '-e', 'TZ=Asia/Shanghai', image)
  let base = baseOf()
  console.log(`容器 ${run} → ${base}`)

  const home = await waitFor(base, '首页')
  const html = await home.text()
  check(/<script[^>]+type="module"/.test(html), '首页是打包后的页面')
  check((home.headers.get('content-security-policy') ?? '').includes("script-src 'self'"), '首页带 CSP')
  check((await statusWithHost(base, 'evil.example')) === 403 && (await statusWithHost(base, 'localhost')) === 200, '只认本机主机名（别的 403）')
  check(docker('exec', run, 'id', '-u') === '1000', '以 node 用户（1000）运行')
  const files = docker('exec', run, 'ls', '/app').split('\n')
  check(['LICENSE', 'THIRD_PARTY_NOTICES.md', 'LICENSES.npm.txt'].every((f) => files.includes(f)), '带许可文件（LICENSE、THIRD_PARTY_NOTICES.md、LICENSES.npm.txt）')
  const label = (key) => docker('image', 'inspect', '-f', `{{index .Config.Labels "org.opencontainers.image.${key}"}}`, image)
  check(label('source') === 'https://github.com/setuna00/tincture' && label('licenses') === 'Apache-2.0', `OCI 标签：source、licenses（版本 ${label('version')}）`)

  const boot = await (await fetch(`${base}/api/bootstrap`, { headers: { 'x-pe-lease': 'new' } })).json()
  check(boot.mode === 'server' && boot.dir === '/data/library' && boot.empty === true, `bootstrap：服务器模式、图库 /data/library、空库（${boot.mode} ${boot.dir}）`)
  check(typeof boot.lease === 'string', 'bootstrap：第一个页面拿到写入租约')
  const write = { 'x-pe-library': boot.libraryId, 'x-pe-lease': boot.lease }
  const id = 'img_smoke'
  const meta = { id, tabId: 't_smoke', batch: 'b1', index: 0, createdAt: Date.UTC(2026, 11, 31, 20), seed: 1, width: 1, height: 1, model: 'nai-diffusion-4-5-full', mime: 'image/png' }
  const put = await fetch(`${base}/api/images`, { method: 'POST', headers: { ...write, 'content-type': 'application/x-pe-image' }, body: framed(meta, { meta: { title: 'smoke' } }, PNG) })
  check(put.status === 201, `写一张图（${put.status}）`)
  const kv = await fetch(`${base}/api/kv`, { method: 'PUT', headers: { ...write, 'content-type': 'application/json' }, body: JSON.stringify({ set: { 'pe:smoke': '"中文"' } }) })
  check(kv.status === 204, `写一个键（${kv.status}）`)
  // Dec 31 20:00 UTC is already January in Asia/Shanghai, so the month folder shows TZ is honored.
  check(docker('exec', run, 'ls', '/data/library/images').split('\n').includes('2027-01'), '月份文件夹按 TZ 分（2027-01）')
  check((await fetch(`${base}/api/library`, { method: 'POST', headers: { ...write, 'content-type': 'application/json' }, body: '{"dir":"/tmp"}' })).status === 404, '换图库文件夹 404')
  check((await fetch(`${base}/api/library/reveal`, { method: 'POST', headers: write })).status === 404, '在资源管理器中打开 404')
  check((await fetch(`${base}/api/agent/file?path=${encodeURIComponent('/etc/passwd')}`)).status === 404, '按路径读文件 404')

  // A page holding the lease keeps its event stream open; the server must still stop on SIGTERM, not wait for SIGKILL.
  const held = await fetch(`${base}/api/lease/events?lease=${boot.lease}`)
  const heldReader = held.body.getReader()
  check(new TextDecoder().decode((await heldReader.read()).value ?? new Uint8Array()).includes('ready'), '页面持有租约、开着租约连接')
  const t = Date.now()
  docker('stop', run)
  const stopSec = (Date.now() - t) / 1000
  const exitCode = docker('inspect', '-f', '{{.State.ExitCode}}', run)
  check(exitCode !== '137' && stopSec < 5, `开着租约连接时 docker stop 正常退出（退出码 ${exitCode}，${stopSec.toFixed(1)} 秒；137 = 等满 10 秒被 SIGKILL）`)
  await heldReader.cancel().catch(() => {})
  docker('start', run)
  base = baseOf()
  await waitFor(base, '重启后')
  const again = await (await fetch(`${base}/api/bootstrap`)).json()
  check(again.libraryId === boot.libraryId && again.kv['pe:smoke'] === '"中文"', '重启后同一个图库、键还在')
  const list = await (await fetch(`${base}/api/images`)).json()
  check(Array.isArray(list) && list.some((i) => i.id === id), '重启后图片列表里有这张图')
  const bytes = Buffer.from(await (await fetch(`${base}/api/images/${id}`)).arrayBuffer())
  check(bytes.equals(PNG), '重启后图片内容一致')
  const kept = await fetch(`${base}/api/kv`, { method: 'PUT', headers: { ...write, 'content-type': 'application/json' }, body: JSON.stringify({ set: { 'pe:smoke': '"重启后"' } }) })
  check(kept.status === 204, `重启后原来的页面带旧租约照常写（${kept.status}）`)
  await takeover(base, boot.libraryId, boot.lease)

  const deadline = Date.now() + 60_000
  let health = ''
  while (Date.now() < deadline && (health = docker('inspect', '-f', '{{.State.Health.Status}}', run)) === 'starting') await new Promise((r) => setTimeout(r, 1000))
  check(health === 'healthy', `健康检查 ${health}`)

  await login()
  refuseWithoutPassword()
}

/** Two pages: the second is held, claims, the first hears "yield", writes its last change, releases; the lease moves. */
async function takeover(base, libraryId, leaseA) {
  const putKv = (lease, value) => fetch(`${base}/api/kv`, { method: 'PUT', headers: { 'x-pe-library': libraryId, 'x-pe-lease': lease, 'content-type': 'application/json' }, body: JSON.stringify({ set: { 'pe:smoke': JSON.stringify(value) } }) })
  const events = await fetch(`${base}/api/lease/events?lease=${leaseA}`)
  const reader = events.body.getReader()
  let buf = ''
  const next = async () => {
    while (!/data: (.*)\n\n/.test(buf)) {
      const { value, done } = await reader.read()
      if (done) return 'end'
      buf += new TextDecoder().decode(value)
    }
    const m = /data: (.*)\n\n/.exec(buf)
    buf = buf.slice(m.index + m[0].length)
    return JSON.parse(m[1]).type
  }
  check((await next()) === 'ready', '第一个页面的租约连接已建立')
  const held = await (await fetch(`${base}/api/bootstrap`, { headers: { 'x-pe-lease': 'new' } })).json()
  check(held.leaseHeld === true && held.lease === undefined, '第二个页面：已在另一个页面中打开')
  const noLease = await putKv('not-the-lease', 'x')
  check(noLease.status === 409 && (await noLease.json()).code === 'LEASE_LOST', '不带当前租约写 409 LEASE_LOST')
  const claim = fetch(`${base}/api/lease/claim`, { method: 'POST' }).then((r) => r.json())
  check((await next()) === 'yield', '第二个页面点「在此处打开」→ 第一个页面收到交出请求')
  check((await putKv(leaseA, '交出前最后一次')).status === 204, '交出前第一个页面还能写')
  check((await fetch(`${base}/api/lease/release`, { method: 'POST', headers: { 'x-pe-lease': leaseA } })).status === 204, '第一个页面交出')
  const { lease: leaseB } = await claim
  check(typeof leaseB === 'string' && leaseB !== leaseA, '第二个页面拿到新租约')
  check((await next()) === 'taken', '第一个页面收到「已被接管」')
  check((await putKv(leaseA, '晚了')).status === 409, '第一个页面之后再写 409')
  const b = await (await fetch(`${base}/api/bootstrap`, { headers: { 'x-pe-lease': leaseB } })).json()
  check(b.lease === leaseB && b.kv['pe:smoke'] === JSON.stringify('交出前最后一次'), '第二个页面读到第一个页面的最后一次写入')
  check((await putKv(leaseB, '新页面')).status === 204, '第二个页面能写')
  await reader.cancel().catch(() => {})
}

async function login() {
  docker('volume', 'create', authRun)
  docker('run', '-d', '--name', authRun, '-v', `${authRun}:/data`, '-p', '127.0.0.1::4520', '-e', `PE_PASSWORD=${PASSWORD}`, image)
  const base = baseOf(authRun)
  console.log(`设了密码的容器 ${authRun} → ${base}`)
  await waitFor(base, '设了密码的容器', Date.now() + 60_000, authRun)
  check(docker('logs', authRun).includes('需要登录'), '启动日志写「需要登录」')
  check((await fetch(`${base}/`)).status === 200, '首页不用登录')
  const anon = await fetch(`${base}/api/bootstrap`)
  check(anon.status === 401 && (await anon.json()).code === 'LOGIN_REQUIRED', `不带 cookie 的 /api 401（${anon.status}）`)
  check((await statusWithHost(base, 'nas.local')) === 401, '设了密码：不查主机名（nas.local 到 401 而不是 403）')
  const post = (url, body, headers = {}) => fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  check((await post('/auth/login', { password: 'nope' })).status === 401, '错密码 401')
  check((await post('/auth/login', { password: PASSWORD }, { origin: 'http://evil.example' })).status === 403, 'Origin 和 Host 不符 403')
  const ok = await post('/auth/login', { password: PASSWORD })
  const setCookie = ok.headers.get('set-cookie') ?? ''
  check(ok.status === 204 && /HttpOnly/.test(setCookie) && /SameSite=Strict/.test(setCookie) && /Max-Age=2592000/.test(setCookie), `登录：204 + HttpOnly、SameSite=Strict、30 天（${setCookie.replace(/=[^;]+;/, '=…;')}）`)
  const cookie = setCookie.split(';')[0]
  const boot = await (await fetch(`${base}/api/bootstrap`, { headers: { cookie, 'x-pe-lease': 'new' } })).json()
  check(boot.mode === 'server' && boot.login === true, 'bootstrap：服务器模式、login: true')
  const kv = await fetch(`${base}/api/kv`, { method: 'PUT', headers: { cookie, 'x-pe-library': boot.libraryId, 'x-pe-lease': boot.lease, 'content-type': 'application/json' }, body: JSON.stringify({ set: { 'pe:smoke': '1' } }) })
  check(kv.status === 204, `登录后能写（${kv.status}）`)
  docker('restart', authRun)
  const again = baseOf(authRun)
  await waitFor(again, '重启后', Date.now() + 60_000, authRun)
  check((await fetch(`${again}/api/bootstrap`, { headers: { cookie } })).status === 200, '重启后 cookie 还有效（签名密钥在 /data/app）')
  const out = await fetch(`${again}/auth/logout`, { method: 'POST' })
  check(out.status === 204 && /Max-Age=0/.test(out.headers.get('set-cookie') ?? ''), '退出登录：清掉 cookie')
  check((await fetch(`${again}/api/bootstrap`)).status === 401, '退出后（不带 cookie）401')
  let limited = 0
  for (let i = 0; i < 12 && !limited; i++) {
    const r = await fetch(`${again}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: `wrong-${i}` }) })
    if (r.status === 429) limited = Number(r.headers.get('retry-after'))
  }
  check(limited > 0, `错密码连续试：限速 429（retry-after ${limited} 秒）`)
}

/** Without a password the server must stay loopback-only, so PE_ALLOWED_HOSTS alone refuses to start. */
function refuseWithoutPassword() {
  let code = 0
  let err = ''
  try {
    execFileSync('docker', ['run', '--rm', '--name', `${run}-refuse`, '-e', 'PE_ALLOWED_HOSTS=nas.local', image], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 })
  } catch (e) {
    code = e.status ?? -1
    err = String(e.stderr ?? '')
  }
  check(code === 1 && err.includes('PE_ALLOWED_HOSTS'), `只设 PE_ALLOWED_HOSTS 不设密码：拒绝启动（退出码 ${code}）`)
}

try {
  await main()
} catch (e) {
  console.error(e)
  failed++
} finally {
  for (const args of [['rm', '-f', run], ['rm', '-f', authRun], ['rm', '-f', `${run}-refuse`], ['volume', 'rm', '-f', run], ['volume', 'rm', '-f', authRun], ...(build ? [['image', 'rm', image]] : [])]) {
    try {
      docker(...args)
    } catch {
    }
  }
}
console.log(failed ? `✗ ${failed} 项没过` : '✓ 全部通过')
process.exit(failed ? 1 : 0)
