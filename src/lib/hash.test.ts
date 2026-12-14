import { createHash, createHmac, webcrypto } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hmacSha256Hex, sha256Hex } from './hash'

const big = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 31) % 256)
const inputs: [string, string | Uint8Array<ArrayBuffer> | ArrayBuffer | DataView<ArrayBuffer>][] = [
  ['empty', ''],
  ['text', 'information_extracted:0.7'],
  ['cjk', '雨夜 · 1girl'],
  ['bytes', big],
  ['ArrayBuffer', big.buffer.slice(0) as ArrayBuffer],
  ['view into a larger buffer', new DataView(big.buffer as ArrayBuffer, 100, 5000)],
]
const nodeBytes = (d: string | Uint8Array | ArrayBuffer | DataView) =>
  typeof d === 'string' ? Buffer.from(d, 'utf8') : d instanceof ArrayBuffer ? Buffer.from(d) : Buffer.from(d.buffer, d.byteOffset, d.byteLength)

afterEach(() => vi.unstubAllGlobals())

describe.each([
  ['native crypto.subtle', () => expect(globalThis.crypto.subtle).toBeDefined()],
  // Plain-HTTP pages (insecure context) have crypto.getRandomValues but no crypto.subtle.
  ['insecure-context fallback', () => {
    vi.stubGlobal('crypto', { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) })
    expect(globalThis.crypto.subtle).toBeUndefined()
  }],
])('%s', (_name, setup) => {
  it.each(inputs)('sha256 of %s matches node:crypto', async (_label, data) => {
    setup()
    expect(await sha256Hex(data)).toBe(createHash('sha256').update(nodeBytes(data)).digest('hex'))
  })

  it('HMAC-SHA256 matches node:crypto', async () => {
    setup()
    const key = Uint8Array.from({ length: 32 }, (_, i) => i * 7)
    for (const msg of ['', 'iVBORw0KGgo=', 'x'.repeat(100_000)])
      expect(await hmacSha256Hex(key, msg)).toBe(createHmac('sha256', key).update(msg).digest('hex'))
  })
})
