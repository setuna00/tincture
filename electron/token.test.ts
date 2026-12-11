import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemCipher, TokenStore, type Cipher, type SafeStorage } from './token.ts'

let root: string
let file: string
let ok: boolean
// Old builds wrote `enc:` (the sync encryptString); the async API writes `v2:` and still reads `enc:`, asking for a rewrite.
const cipher: Cipher = {
  available: async () => ok,
  encrypt: async (s) => Buffer.from(`v2:${[...s].reverse().join('')}`),
  decrypt: async (b) => {
    const s = b.toString()
    const m = /^(enc|v2):/.exec(s)
    if (!m) throw new Error('解不开')
    return { result: [...s.slice(m[0].length)].reverse().join(''), shouldReEncrypt: m[1] === 'enc' }
  },
}
const legacyEncrypt = (s: string) => Buffer.from(`enc:${[...s].reverse().join('')}`)

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'pe-token-'))
  file = path.join(root, '程序目录', 'nai-token.bin')
  ok = true
})
afterEach(() => rm(root, { recursive: true, force: true }))

it('存进去再读出来；文件里只有密文；空 = 删掉', async () => {
  const t = new TokenStore(file, cipher)
  expect(await t.get()).toBe('')
  await t.set('pst-abc123')
  expect(await t.get()).toBe('pst-abc123')
  expect(readFileSync(file, 'utf8')).not.toContain('pst-abc123')
  expect(await new TokenStore(file, cipher).get()).toBe('pst-abc123')
  await t.set('')
  expect(existsSync(file)).toBe(false)
  expect(await t.get()).toBe('')
})

it('解不开（换了系统用户 / 文件坏了）= 空', async () => {
  const t = new TokenStore(file, cipher)
  await t.set('pst-abc123')
  writeFileSync(file, 'garbage')
  expect(await t.get()).toBe('')
})

it('系统加密不可用：报错，不写明文', async () => {
  ok = false
  const t = new TokenStore(file, cipher)
  await expect(t.set('pst-abc123')).rejects.toThrow('系统加密不可用')
  expect(existsSync(file)).toBe(false)
})

describe('升级前存的 token（同步 API 加密）', () => {
  beforeEach(() => {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, legacyEncrypt('pst-old'))
  })

  it('照样读得出，并用新格式写回', async () => {
    expect(await new TokenStore(file, cipher).get()).toBe('pst-old')
    expect(readFileSync(file, 'utf8')).toMatch(/^v2:/)
    expect(await new TokenStore(file, cipher).get()).toBe('pst-old')
  })

  it('写回时加密不可用：照样读得出，文件不动', async () => {
    ok = false
    expect(await new TokenStore(file, cipher).get()).toBe('pst-old')
    expect(readFileSync(file, 'utf8')).toMatch(/^enc:/)
  })
})

it('读写按顺序执行：读时写回不会盖掉之后存的', async () => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, legacyEncrypt('pst-old'))
  const t = new TokenStore(file, cipher)
  const [read] = await Promise.all([t.get(), t.set('pst-new')])
  expect(read).toBe('pst-old')
  expect(await t.get()).toBe('pst-new')
})

describe('系统加密（safeStorage）', () => {
  const fake = (backend: string, available = true): SafeStorage => ({
    isAsyncEncryptionAvailable: async () => available,
    encryptStringAsync: async (s) => Buffer.from(s),
    decryptStringAsync: async (b) => ({ result: b.toString(), shouldReEncrypt: false }),
    getSelectedStorageBackend: () => backend,
  })

  it('Linux 没有密钥环（basic_text）= 不可用，存不了', async () => {
    expect(await systemCipher(fake('basic_text'), 'linux').available()).toBe(false)
    await expect(new TokenStore(file, systemCipher(fake('basic_text'), 'linux')).set('pst-abc123')).rejects.toThrow('系统加密不可用')
    expect(existsSync(file)).toBe(false)
  })

  it('Linux 有密钥环、Windows、Mac：按系统报的可用', async () => {
    expect(await systemCipher(fake('gnome_libsecret'), 'linux').available()).toBe(true)
    expect(await systemCipher(fake('kwallet6'), 'linux').available()).toBe(true)
    expect(await systemCipher(fake('unknown'), 'win32').available()).toBe(true)
    expect(await systemCipher(fake('unknown'), 'darwin').available()).toBe(true)
    expect(await systemCipher(fake('unknown', false), 'win32').available()).toBe(false)
  })
})
