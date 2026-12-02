// AI preview: changed tags marked in place; right-click rejects one tag or a whole change (optional reason); ask AI's next turn lists what was rejected.
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { GOOD_KEY, startFakeAi } from './fake-ai.mjs'
import { E2E_URL, isolate, resetStore } from './store.mjs'

const theme = process.argv[2] ?? 'light'
const prefix = process.argv[3] ?? 'ai-reject'
const out = 'e2e/shots'
mkdirSync(out, { recursive: true })

const fake = await startFakeAi()
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
await isolate(ctx)
await ctx.route(/novelai\.net/, (route) => route.abort())
const page = await ctx.newPage()
const errors = []
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(E2E_URL)
await page.getByTestId('status-bar').waitFor()
await resetStore(page, { theme })
await page.reload()
await page.waitForLoadState('networkidle').catch(() => {})

const fails = []
const check = (ok, msg) => (ok ? console.log('ok  ', msg) : (fails.push(msg), console.log('FAIL', msg)))
const name = (n) => `${out}/${prefix}-${n}-${theme}.png`
const clip = async (boxes, n, pad = 10) => {
  const bs = await Promise.all(boxes.map((l) => l.boundingBox()))
  const x = Math.min(...bs.map((b) => b.x)) - pad
  const y = Math.min(...bs.map((b) => b.y)) - pad
  const r = Math.max(...bs.map((b) => b.x + b.width)) + pad
  const btm = Math.max(...bs.map((b) => b.y + b.height)) + pad
  await page.screenshot({ path: name(n), clip: { x, y, width: r - x, height: btm - y } })
  console.log('shot', name(n))
}
const T = (id) => page.getByTestId(id)
const settle = () => page.waitForTimeout(300)
const chats = () => fake.requests.filter((r) => r.url === '/v1/chat/completions')
const doc = () => page.evaluate(async () => { const t = await window.__peImport('/src/store/tabs.ts'); return t.getDocStore(t.useTabs.getState().activeId).getState().doc })
const lits = (chips) => page.evaluate(async (chips) => chips.map((await window.__peImport('/src/lib/ai-doc.ts')).chipWithWeight), chips)
const reply = (o) => `改成黄昏：\n\n\`\`\`json\n${JSON.stringify({ $schema: 'pe-doc-ai/2', ...o })}\n\`\`\``
const waitAi = (n) => page.waitForFunction((n) => document.querySelectorAll('[data-testid=ai-chat-ai]').length === n && !document.querySelector('[data-testid=ai-chat-streaming]'), n, { timeout: 10000 })
const send = async (text, n) => {
  await T('ai-chat-input').fill(text)
  await T('ai-chat-input').press('Enter')
  await waitAi(n)
}
await page.addStyleTag({ content: '[data-sonner-toaster] { visibility: hidden !important }' })

await page.evaluate(
  async ({ url, key }) => {
    const { useAi } = await window.__peImport('/src/store/ai.ts')
    useAi.getState().saveService({ id: 'ai_fake', preset: 'custom', url, model: 'fake-model', key })
    useAi.getState().setCurrent('ai_fake')
  },
  { url: fake.url, key: GOOD_KEY },
)
await T('rail-ai').click()
await T('ai-chat').waitFor()

const d0 = await doc()
const scene = d0.base.prompt.find((s) => s.name === '场景')
const ch = d0.characters[0]
const look = ch.prompt[0]
const st = scene.chips.filter((c) => !c.disabled)
// scene: first tag reweighted, two removed, two added; look: one added
const reweighted = st[0]
const removed = [st[2], st[st.length - 1]]
const sceneTags = [`1.4::${reweighted.text}::`, ...(await lits(st.filter((c) => c !== reweighted && !removed.includes(c)))), 'sunset', 'orange sky']
const lookTags = [...(await lits(look.chips.filter((c) => !c.disabled))), 'blush']
fake.reply({ text: reply({ prompt: [{ id: scene.id, tags: sceneTags }], characters: [{ id: ch.id, prompt: [{ id: look.id, tags: lookTags }] }] }) })
await send('换成黄昏', 1)
await T('ai-chat-card-preview').last().click()
const dlg = T('ai-import')
await dlg.waitFor()
await settle()
const sceneRow = dlg.getByTestId('ai-change').filter({ hasText: '场景' })
const lookRow = dlg.getByTestId('ai-change').filter({ hasText: '外观' })
const chip = (row, text) => row.getByTestId('ai-chip').filter({ has: page.locator('.chip-text', { hasText: new RegExp(`^${text}$`) }) })

check((await sceneRow.locator('[data-mk=add]').count()) === 2 && (await lookRow.locator('[data-mk=add]').count()) === 1, '新加的描边：sunset、orange sky、blush')
check((await sceneRow.locator('[data-mk=w]').count()) === 1 && (await chip(sceneRow, reweighted.text).getByTestId('chip-weight').innerText()).replace(/\s/g, '') === `${reweighted.weight}→1.4`, `改权重：权重格写「${reweighted.weight}→1.4」`)
const rmTexts = await sceneRow.locator('[data-mk=rm] .chip-text').allInnerTexts()
check(JSON.stringify(rmTexts) === JSON.stringify(removed.map((c) => c.text)), `移除的放回原位：${rmTexts}`)
const order = await sceneRow.locator('[data-testid=ai-chip] .chip-text').allInnerTexts()
check(order.indexOf(removed[0].text) === scene.chips.findIndex((c) => c.id === removed[0].id), '移除的 tag 在原来的位置')
check((await dlg.getByTestId('ai-removed').count()) === 0, '块下面不再单列「移除 …」')
const rmDeco = await sceneRow.locator('[data-mk=rm] .chip-text').first().evaluate((el) => getComputedStyle(el).textDecorationLine)
check(rmDeco.includes('line-through'), '移除的：删除线')
const outline = await chip(sceneRow, 'sunset').evaluate((el) => getComputedStyle(el).outlineStyle)
check(outline === 'solid', '新加的：实线描边')
const plain = sceneRow.locator('[data-testid=ai-chip]:not([data-mk])').first()
check((await plain.evaluate((el) => getComputedStyle(el).opacity)) === '0.45', '没动的 tag：变淡 0.45')
check((await chip(sceneRow, 'sunset').evaluate((el) => getComputedStyle(el).opacity)) === '1', '改过的 tag：不变淡')
await page.mouse.move(2, 890)
await clip([sceneRow, lookRow], 'marks')

// reject one added tag
await chip(sceneRow, 'orange sky').click({ button: 'right' })
await T('ai-reject-menu').waitFor()
check((await T('ai-reject-menu').innerText()).replace(/\s+/g, ' ').trim() === '不添加 不添加，并注明原因', '右键新加的 tag：不添加 / 不添加，并注明原因')
await page.waitForTimeout(200)
await clip([chip(sceneRow, 'orange sky'), T('ai-reject-menu')], 'menu')
await T('ai-reject').click()
await settle()
check((await chip(sceneRow, 'orange sky').getAttribute('data-rej')) === '', '拒绝：orange sky 带灰虚线框')
check((await chip(sceneRow, 'orange sky').evaluate((el) => getComputedStyle(el).outlineStyle)) === 'dashed', '拒绝：虚线框')
check((await sceneRow.innerText()).includes('已拒绝 1'), '区块头：已拒绝 1')

// reject a removal with a reason; Enter only confirms the reason
await chip(sceneRow, removed[0].text).click({ button: 'right' })
check((await T('ai-reject').innerText()) === '保留', '右键移除的 tag：保留')
await T('ai-reject-reason').click()
await T('ai-reason-input').waitFor()
await page.waitForTimeout(200)
check(await T('ai-reason-input').evaluate((el) => el === document.activeElement), '理由输入框拿到焦点')
await T('ai-reason-input').fill('要保留')
await clip([chip(sceneRow, removed[0].text), T('ai-reason')], 'reason')
await T('ai-reason-input').press('Enter')
await settle()
check(await dlg.isVisible(), 'Enter 只确认理由，不应用、不关弹窗')
check((await T('ai-reason').count()) === 0, '理由框收起')
check((await chip(sceneRow, removed[0].text).getAttribute('data-rej')) === '', `拒绝移除 ${removed[0].text}：放回`)
await chip(sceneRow, removed[0].text).hover()
await page.waitForTimeout(800)
check((await page.getByRole('tooltip').innerText()).includes('已拒绝：要保留'), '悬停：已拒绝：要保留')
await page.mouse.move(2, 890)

// reject the weight, then undo
await chip(sceneRow, reweighted.text).click({ button: 'right' })
check((await T('ai-reject').innerText()) === `保持权重 ${reweighted.weight}`, `右键改权重的：保持权重 ${reweighted.weight}`)
await T('ai-reject').click()
await settle()
check((await chip(sceneRow, reweighted.text).getByTestId('chip-weight').count()) === (reweighted.weight === 1 ? 0 : 1), '拒绝改权重：显示原来的权重')
await chip(sceneRow, reweighted.text).click({ button: 'right' })
check((await T('ai-reject-undo').innerText()) === '恢复为 1.4', '右键被拒的：恢复为 1.4')
await T('ai-reject-undo').click()
await settle()
check((await chip(sceneRow, reweighted.text).getAttribute('data-rej')) === null, '撤销拒绝：回到改动')
// Esc only closes the reason box
await chip(sceneRow, reweighted.text).click({ button: 'right' })
await T('ai-reject-reason').click()
await T('ai-reason-input').waitFor()
await T('ai-reason-input').fill('cancel this reason')
await page.keyboard.press('Escape')
await settle()
check(await dlg.isVisible(), 'Esc 只收起理由框，弹窗还在')
check((await chip(sceneRow, reweighted.text).getAttribute('data-rej')) === null, 'Esc：没拒绝')

// reject the whole look change with a reason (right-click the row head)
await lookRow.getByText('外观').first().click({ button: 'right' })
check((await T('ai-reject-menu').innerText()).includes('不应用此处'), '右键区块头：不应用此处')
await T('ai-reject-reason').click()
await T('ai-reason-input').fill('保留角色')
await T('ai-reason-ok').click()
await settle()
check((await lookRow.getByTestId('ai-change-reason').innerText()) === '原因：保留角色', '点击确认保存原因')
await lookRow.getByText('外观').first().click({ button: 'right' })
await T('ai-reject-reason').click()
await T('ai-reason-input').fill('角色不改')
await dlg.getByRole('heading').first().click()
await settle()
check((await lookRow.getByTestId('ai-change-check').getAttribute('data-state')) === 'unchecked', '整处拒绝 = 取消勾')
check((await lookRow.getByTestId('ai-change-reason').innerText()) === '原因：角色不改', '点理由框外仍保留原因')
await page.mouse.move(2, 890)
await page.waitForTimeout(200)
await clip([sceneRow, lookRow], 'rejected')

await T('ai-import-apply').click()
await settle()
const d1 = await doc()
const s1 = d1.base.prompt.find((s) => s.name === '场景').chips.map((c) => c.text)
check(s1.includes('sunset') && !s1.includes('orange sky'), '应用：sunset 加了，拒掉的 orange sky 没加')
check(s1.includes(removed[0].text) && !s1.includes(removed[1].text), `应用：拒掉移除的 ${removed[0].text} 留着，${removed[1].text} 移除了`)
check(s1.indexOf(removed[0].text) === scene.chips.findIndex((c) => c.id === removed[0].id), '留着的在原位')
check(d1.base.prompt.find((s) => s.name === '场景').chips.find((c) => c.text === reweighted.text).weight === 1.4, '权重照改')
check(!d1.characters[0].prompt[0].chips.some((c) => c.text === 'blush'), '整处拒绝的角色没改')
check((await T('ai-chat-card-status').last().innerText()).startsWith('已部分应用'), '卡片：已部分应用')

fake.reply({ text: '好的。' })
await T('ai-chat-mode-chat').click()
await send('为什么用 sunset', 2)
const last = chats().at(-1).body.messages
const note = last.at(-1).content
check(note.startsWith('[Editor] The user reviewed your last edit and applied part of it. Rejected:\n'), '下一条：[Editor] 部分应用 + Rejected:')
check(note.includes('- 场景: adding "orange sky"\n'), '清单：场景: adding "orange sky"')
check(note.includes(`- 场景: removing "${removed[0].text}" (kept) (reason: 要保留)`), '清单：拒绝移除 + 理由')
check(/- .*外观.* \(reason: 角色不改\)/.test(note), '清单：整处不勾 + 理由')
check(last[0].content.includes('A rejection is about that edit only, not a standing rule.'), 'system：拒绝只管那一次')

// all tag changes rejected → the change unchecks itself; checking it again starts over
await T('ai-chat-card-preview').first().click()
await dlg.waitFor()
await settle()
const row2 = dlg.getByTestId('ai-change').filter({ hasText: '场景' })
const marked = row2.locator('[data-mk]')
const n = await marked.count()
for (let i = 0; i < n; i++) {
  if ((await row2.getByTestId('ai-change-check').getAttribute('data-state')) !== 'checked') break
  await marked.nth(i).click({ button: 'right' })
  await T('ai-reject').click()
  await page.waitForTimeout(150)
}
check((await row2.getByTestId('ai-change-check').getAttribute('data-state')) === 'unchecked', `全拒了（${n} 个）：自动取消勾`)
await row2.getByTestId('ai-change-check').click()
await settle()
check((await row2.locator('[data-rej]').count()) === 0, '重新勾上：清掉拒绝')
await page.keyboard.press('Escape')

check(!errors.length, `console 无报错${errors.length ? '：' + errors.join(' | ') : ''}`)
await browser.close()
fake.close?.()
console.log(fails.length ? `\n${fails.length} FAIL` : '\nall ok')
process.exit(fails.length ? 1 : 0)
