// Electron safeStorage encrypts with the OS (Windows DPAPI, macOS Keychain, Linux libsecret / KWallet), so ciphertext is bound to the user account.
// Keep token ciphertext outside the library because library folders may be shared or backed up.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export interface Cipher {
  available(): Promise<boolean>
  encrypt(plain: string): Promise<Buffer>
  /** `shouldReEncrypt`: the data decrypted but was written with an old key or weaker scheme; write it again. */
  decrypt(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
}

/** The part of Electron's safeStorage the cipher uses (the async API; the sync one is deprecated and removed in Electron 46). */
export interface SafeStorage {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(data: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>
  getSelectedStorageBackend(): string
}

/** Linux without a keyring falls back to `basic_text`, a hardcoded key; treat it as unavailable instead of storing weakly encrypted tokens. */
export function systemCipher(ss: SafeStorage, platform: NodeJS.Platform): Cipher {
  return {
    available: async () => (await ss.isAsyncEncryptionAvailable()) && !(platform === 'linux' && ss.getSelectedStorageBackend() === 'basic_text'),
    encrypt: (s) => ss.encryptStringAsync(s),
    decrypt: (b) => ss.decryptStringAsync(b),
  }
}

export class TokenStore {
  private file: string
  private cipher: Cipher
  /** Reads may rewrite the file (re-encryption), so every operation runs after the previous one. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(file: string, cipher: Cipher) {
    this.file = file
    this.cipher = cipher
  }

  private run<T>(op: () => Promise<T>): Promise<T> {
    const next = this.queue.then(op, op)
    this.queue = next.catch(() => {})
    return next
  }

  /** A different user account or damaged ciphertext may prevent decryption; treat the token as absent. */
  get(): Promise<string> {
    return this.run(async () => {
      if (!existsSync(this.file)) return ''
      let plain: { result: string; shouldReEncrypt: boolean }
      try {
        plain = await this.cipher.decrypt(readFileSync(this.file))
      } catch {
        return ''
      }
      if (plain.shouldReEncrypt) await this.write(plain.result).catch(() => {})
      return plain.result
    })
  }

  /** Fail when system encryption is unavailable; a plaintext fallback would expose the token. */
  set(token: string): Promise<void> {
    return this.run(async () => {
      if (!token) {
        // Node 24 rmSync can silently leave paths containing Chinese characters; unlink the file directly.
        if (existsSync(this.file)) unlinkSync(this.file)
        return
      }
      await this.write(token)
    })
  }

  private async write(token: string) {
    if (!(await this.cipher.available())) throw new Error('系统加密不可用')
    const data = await this.cipher.encrypt(token)
    mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, data)
    renameSync(tmp, this.file)
  }
}
