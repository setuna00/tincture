// Docker smoke test: start the image with a fresh volume, open the page, bootstrap, write an image, restart, and read it back.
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
const baseOf = () => `http://127.0.0.1:${docker('port', run, '4520/tcp').split('\n')[0].split(':').pop()}`

async function waitFor(base, what, deadline = Date.now() + 60_000) {
  for (;;) {
    try {
      const r = await fetch(`${base}/`)
      if (r.ok) return r
    } catch {
    }
    if (Date.now() > deadline) throw new Error(`${what}：60 秒内没有起来\n${docker('logs', run)}`)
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

  const boot = await (await fetch(`${base}/api/bootstrap`)).json()
  check(boot.mode === 'server' && boot.dir === '/data/library' && boot.empty === true, `bootstrap：服务器模式、图库 /data/library、空库（${boot.mode} ${boot.dir}）`)
  const write = { 'x-pe-library': boot.libraryId }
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

  const t = Date.now()
  docker('restart', run)
  console.log(`重启 ${((Date.now() - t) / 1000).toFixed(1)} 秒（SIGTERM 正常退出时远小于 10 秒）`)
  base = baseOf()
  await waitFor(base, '重启后')
  const again = await (await fetch(`${base}/api/bootstrap`)).json()
  check(again.libraryId === boot.libraryId && again.kv['pe:smoke'] === '"中文"', '重启后同一个图库、键还在')
  const list = await (await fetch(`${base}/api/images`)).json()
  check(Array.isArray(list) && list.some((i) => i.id === id), '重启后图片列表里有这张图')
  const bytes = Buffer.from(await (await fetch(`${base}/api/images/${id}`)).arrayBuffer())
  check(bytes.equals(PNG), '重启后图片内容一致')

  const deadline = Date.now() + 60_000
  let health = ''
  while (Date.now() < deadline && (health = docker('inspect', '-f', '{{.State.Health.Status}}', run)) === 'starting') await new Promise((r) => setTimeout(r, 1000))
  check(health === 'healthy', `健康检查 ${health}`)
}

try {
  await main()
} catch (e) {
  console.error(e)
  failed++
} finally {
  for (const args of [['rm', '-f', run], ['volume', 'rm', '-f', run], ...(build ? [['image', 'rm', image]] : [])]) {
    try {
      docker(...args)
    } catch {
    }
  }
}
console.log(failed ? `✗ ${failed} 项没过` : '✓ 全部通过')
process.exit(failed ? 1 : 0)
