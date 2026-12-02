// AI agent inserts random sections and edits their rules through MCP (insert_random / edit_random): applied at once, one undo step each.
// node e2e/agent-random.mjs   (needs the test server: npm run dev:test)
import { chromium } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const MCP = new URL('/mcp', E2E_URL)
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await isolate(ctx)
await ctx.route(/novelai\.net/, (route) => route.abort())
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && !/novelai\.net|Failed to load resource|503|Service Unavailable|404/.test(m.text()) && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const mod = (p) => `(await window.__peImport('${p}'))`
const run = (body) => page.evaluate(`(async () => { ${body} })()`)
const store = (tab) => `${mod('/src/store/tabs.ts')}.getDocStore(${JSON.stringify(tab)})`
const docOf = (tab) => run(`return ${store(tab)}.getState().doc`)
const undo = (tab) => run(`${store(tab)}.temporal.getState().undo()`)
const redo = (tab) => run(`${store(tab)}.temporal.getState().redo()`)
const findSec = (doc, id) => [...doc.base.prompt, ...doc.base.uc, ...doc.characters.flatMap((c) => [...c.prompt, ...c.uc])].find((s) => s.id === id)
const toast = (text) => page.locator('[data-sonner-toast]').filter({ hasText: text })

await page.goto(E2E_URL)
await resetStore(page)
await page.reload()
await page.waitForSelector('[data-testid=export-panel]', { timeout: 60000 })
// Review mode stays on: random sections are applied at once anyway.
await run(`${mod('/src/store/ai.ts')}.useAi.getState().setAgent({ on: true, mode: 'preview' })`)
await page.waitForFunction(async () => (await fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status !== 503, null, { timeout: 10000 })

const c = new Client({ name: 'e2e-random', version: '1.0.0' })
await c.connect(new StreamableHTTPClientTransport(MCP))
const call = async (name, args = {}) => {
  const r = await c.callTool({ name, arguments: args }, undefined, { timeout: 120000 })
  const text = r.content.filter((x) => x.type === 'text').map((x) => x.text).join('')
  let json = null
  try {
    json = r.isError ? null : JSON.parse(text)
  } catch {}
  return { error: !!r.isError, text, json }
}

const tools = (await c.listTools()).tools.map((t) => t.name)
check(tools.length === 17 && tools.includes('insert_random') && tools.includes('edit_random'), `17 个工具，含 insert_random / edit_random`)

const { tab } = (await call('new_document', { title: '随机' })).json
let doc = await docOf(tab)
const main = doc.base.prompt[0].id

// Artist random after the first section, with every artist field.
const ins = await call('insert_random', { tab, kind: 'artist', after: main, sources: [{ kind: 'artists', by: 'rep', top: 500 }], count: 2, weight: 'rand', weight_range: [0.8, 1.2] })
doc = await docOf(tab)
const art = ins.json?.section
const artSec = findSec(doc, art)
const weights = artSec?.chips.map((x) => x.weight) ?? []
check(!ins.error && doc.base.prompt[1]?.id === art && artSec.name === '画师' && artSec.chips.length === 2 && artSec.chips.every((x) => x.type === 'artist'), `插入画师随机：在「新区块」后面、抽了 2 位（${artSec?.chips.map((x) => x.text).join(', ')}）`)
check(weights.every((w) => w >= 0.8 - 1e-9 && w <= 1.2 + 1e-9 && Math.abs(w * 20 - Math.round(w * 20)) < 1e-6), `权重随机在 0.8–1.2、按 0.05（${weights.join(', ')}）`)
check(JSON.stringify(artSec?.random.source) === '[{"kind":"artists","by":"rep","top":500}]' && artSec.random.weight === 'rand' && artSec.random.weightRange.join() === '0.8,1.2', '规则存下：代表作人气前 500、随机权重 0.8–1.2')
check(ins.json?.tags.length === 2 && ins.json.rule.sources[0].top === 500 && ins.json.rule.count === 2, '返回 tags + rule')
check((await page.getByRole('dialog').count()) === 0 && (await toast('AI 代理已插入随机区块「画师」').count()) === 1, '「先预览」开着也直接插，toast「AI 代理已插入随机区块「画师」」')
await undo(tab)
check(!findSec(await docOf(tab), art), '撤销一步 = 整块没了')
await redo(tab)
check(findSec(await docOf(tab), art)?.chips.length === 2, '重做回来')

const read = (await call('read_document', { tab })).text
check(read.includes(`- ${art} "画师" in prompt: draws 2 artists; nothing locked; rule {"kind":"artist","count":2,"popularity":0,"sources":[{"kind":"artists","by":"rep","top":500}],"weight":"rand","weight_range":[0.8,1.2]}`), 'read_document：随机区块那一行带规则')

// edit_random: count, then weights, then range with a lock.
const names = (id) => docOf(tab).then((d) => findSec(d, id).chips.map((x) => x.text))
const two = await names(art)
const e1 = await call('edit_random', { tab, section: art, count: 4 })
const four = await names(art)
check(!e1.error && four.length === 4 && two.every((n) => four.includes(n)) && e1.json.drawn.length === 2, `抽几个 2 → 4：原来的留着、补抽 2 位（${four.join(', ')}）`)
check((await toast('AI 代理已修改随机区块「画师」').count()) >= 1, 'toast「AI 代理已修改随机区块「画师」」')
await undo(tab)
check((await names(art)).join() === two.join() && findSec(await docOf(tab), art).random.count.join() === '2,2', '撤销一步回到 2 位（规则和抽到的一起）')
await redo(tab)
const e2 = await call('edit_random', { tab, section: art, weight: 'main', weight_main: 1.5, weight_rest: 1 })
doc = await docOf(tab)
const w2 = findSec(doc, art).chips.map((x) => x.weight)
check(!e2.error && (await names(art)).join() === four.join() && w2[0] === 1.5 && w2.slice(1).every((w) => w === 1), `权重改主次 1.5：人不换，第一位 1.5、其余 1（${w2.join(', ')}）`)
await run(`${mod('/src/components/editor/random-ops.ts')}.lockRandom(${store(tab)}, ${JSON.stringify(art)}, [${JSON.stringify(four[1])}])`)
const e3 = await call('edit_random', { tab, section: art, sources: [{ kind: 'artists', by: 'count', minCount: 1000 }], popularity: 0.4 })
const after = await names(art)
doc = await docOf(tab)
check(!e3.error && after.includes(four[1]) && e3.json.locked?.includes(`artist:${four[1]}`) && findSec(doc, art).random.popularity === 0.4 && findSec(doc, art).random.source[0].minCount === 1000, `改范围（作品数 ≥1000）：锁住的 ${four[1]} 留着（${after.join(', ')}）`)
const kindChange = await call('edit_random', { tab, section: art, kind: 'tag' })
check(kindChange.error && /kind cannot change/.test(kindChange.text), `改种类：出错（${kindChange.text.slice(0, 50)}）`)
check(/not a random section/.test((await call('edit_random', { tab, section: main, count: 1 })).text), '不是随机区块：出错')

// Tag random from a user list (live), into the negative box.
const made = (await call('edit_list', { create: '天气', ops: [{ op: 'add_tags', node: '天', tags: ['rain', 'snow'] }] })).json
const lists = (await call('list_lists')).json
check(Array.isArray(lists.lists) && lists.artist_collections.some((x) => x.id === 'fav' && x.name === 'Favorites'), `list_lists：lists + artist_collections（${lists.artist_collections.map((x) => x.name).join(', ')}）`)
const node = (await call('read_list', { list: made.list })).json.nodes[0].id
const tagIns = await call('insert_random', { tab, kind: 'tag', box: 'uc', sources: [{ kind: 'mylist', list: made.list, node }], count: 2 })
doc = await docOf(tab)
const tagSec = findSec(doc, tagIns.json?.section)
check(!tagIns.error && doc.base.uc.some((s) => s.id === tagSec?.id) && tagSec.chips.map((x) => x.text).sort().join() === 'rain,snow', `自建 list 来源插进负面：抽到 rain、snow`)
await call('edit_list', { list: made.list, ops: [{ op: 'add_tags', node, tags: ['fog'] }] })
const e4 = await call('edit_random', { tab, section: tagSec.id, count: 3 })
check(e4.json?.tags.includes('fog'), `list 里加了 fog，再抽能抽到（${e4.json?.tags.join(', ')}）`)
const picked = await call('insert_random', { tab, kind: 'tag', picked: ['thin eyebrows', 'smile'], count: 1 })
check(!picked.error && picked.json.unknown?.join() === 'thin eyebrows', `单独选择的：库里没有的照收，返回 unknown（${picked.json?.unknown}）`)

// Character random: a new character box, works + gender.
const chIns = await call('insert_random', { tab, kind: 'character', works: ['sousou no frieren'], genders: ['female'] })
doc = await docOf(tab)
const ch = doc.characters.find((x) => x.id === chIns.json?.character)
check(!chIns.error && ch && ch.gender === 'female' && ch.prompt[0].random.kind === 'char' && ch.prompt[0].chips.some((x) => x.text === 'sousou no frieren'), `角色随机：新角色框、女、芙莉莲里的人（${ch?.prompt[0].chips.map((x) => x.text).join(', ')}）`)
check((await toast('AI 代理已添加随机角色').count()) === 1, 'toast「AI 代理已添加随机角色」')
const e5 = await call('edit_random', { tab, section: ch.prompt[0].id, genders: ['male'] })
doc = await docOf(tab)
check(!e5.error && doc.characters.find((x) => x.id === ch.id).gender === 'male', '改性别 → 框的性别跟着换')

// Errors come back with reasons; nothing is inserted.
const n = (await docOf(tab)).base.prompt.length
const errs = [
  [{ kind: 'tag' }, /needs `sources` or `picked`/],
  [{ kind: 'tag', sources: [{ kind: 'list', list: 'a', path: '没有这个分类' }] }, /browse_categories/],
  [{ kind: 'artist', sources: [{ kind: 'artistColl', coll: '不存在' }] }, /artist_collections/],
  [{ kind: 'character', works: ['no such work'] }, /No characters of the work/],
  [{ kind: 'artist', after: 's_nope' }, /No section/],
  [{ kind: 'artist', sources: [{ kind: 'artists', top: 300 }] }, /Invalid insert_random arguments/],
]
for (const [args, re] of errs) {
  const r = await call('insert_random', { tab, ...args })
  check(r.error && re.test(r.text), `出错：${r.text.slice(0, 70)}`)
}
check((await docOf(tab)).base.prompt.length === n, '出错的都没插')

check(errors.length === 0, `没有 console 报错（${errors.slice(0, 3).join(' | ')}）`)
await c.close()
await browser.close()
if (fails.length) {
  console.log(`\n${fails.length} failed`)
  process.exit(1)
}
console.log('\nall ok')
