// Plain-HTTP LAN access to the Docker version is an insecure context without crypto.subtle; @noble/hashes covers it there.
// Secure contexts (https, localhost, the desktop app) keep using the native API.
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

const subtle = (): SubtleCrypto | undefined => globalThis.crypto?.subtle

function bytes(d: BufferSource | string): Uint8Array<ArrayBuffer> {
  if (typeof d === 'string') return new TextEncoder().encode(d)
  if (d instanceof ArrayBuffer) return new Uint8Array(d)
  return new Uint8Array(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength)
}

export async function sha256Hex(data: BufferSource | string): Promise<string> {
  const s = subtle()
  return bytesToHex(s ? new Uint8Array(await s.digest('SHA-256', bytes(data))) : sha256(bytes(data)))
}

const keys = new WeakMap<Uint8Array, Promise<CryptoKey>>()

export async function hmacSha256Hex(key: Uint8Array<ArrayBuffer>, message: string): Promise<string> {
  const s = subtle()
  if (!s) return bytesToHex(hmac(sha256, key, bytes(message)))
  let k = keys.get(key)
  if (!k) keys.set(key, (k = s.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])))
  return bytesToHex(new Uint8Array(await s.sign('HMAC', await k, bytes(message))))
}
