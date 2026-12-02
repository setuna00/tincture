import { describe, expect, it } from 'vitest'

const zh = import.meta.glob('./zh/*.json', { eager: true, import: 'default' })
const en = import.meta.glob('./en/*.json', { eager: true, import: 'default' })
const files = (resources: Record<string, unknown>) => Object.keys(resources).map((p) => p.split('/').at(-1)!).sort()
const plural = /_(zero|one|two|few|many|other)$/

function leaves(value: unknown, prefix = ''): [string, unknown][] {
  if (value && typeof value === 'object' && !Array.isArray(value))
    return Object.entries(value).flatMap(([key, child]) => leaves(child, prefix ? `${prefix}.${key}` : key))
  return [[prefix, value]]
}

describe('locale resources', () => {
  it('has matching region files', () => {
    expect(files(zh).length).toBeGreaterThan(0)
    expect(files(en)).toEqual(files(zh))
  })

  for (const file of files(zh)) {
    it(`${file}: keys match after normalizing plural suffixes`, () => {
      const keys = (value: unknown) => [...new Set(leaves(value).map(([k]) => k.replace(plural, '')))].sort()
      expect(keys(en[`./en/${file}`])).toEqual(keys(zh[`./zh/${file}`]))
    })
  }

  for (const [lang, resources] of Object.entries({ zh, en })) {
    it(`${lang}: all values are nonempty strings`, () => {
      for (const [file, value] of Object.entries(resources)) {
        for (const [key, text] of leaves(value)) {
          expect(typeof text, `${file}:${key}`).toBe('string')
          expect((text as string).trim(), `${file}:${key}`).not.toBe('')
        }
      }
    })
  }

  it('English resources contain no Han characters', () => {
    for (const [file, value] of Object.entries(en))
      for (const [key, text] of leaves(value)) expect(text, `${file}:${key}`).not.toMatch(/\p{Script=Han}/u)
  })
})
