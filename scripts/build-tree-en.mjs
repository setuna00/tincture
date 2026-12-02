import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const names = {}
for (const line of readFileSync(new URL('data/tags/tree/en.tsv', root), 'utf8').split(/\r?\n/)) {
  if (!line || line.startsWith('#')) continue
  const [zh, en, extra] = line.split('\t')
  if (!zh || !en || extra !== undefined || /\p{Script=Han}/u.test(en) || Object.hasOwn(names, zh)) throw new Error(`Invalid or duplicate translation: ${line}`)
  names[zh] = en
}
const output = new URL('src/assets/tags/tree-en.json', root)
writeFileSync(output, `${JSON.stringify(names, null, 2)}\n`)
console.log(`Wrote ${Object.keys(names).length} names to ${fileURLToPath(output)}`)
