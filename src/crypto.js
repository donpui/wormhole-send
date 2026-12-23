// Cryptographic and byte utilities. Everything here runs unchanged in browsers
// and Node. Hashing uses @noble/hashes instead of crypto.subtle because it is
// synchronous, supports incremental hashing, and works outside secure contexts.
import { hkdf as nobleHkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js'
import nacl from 'tweetnacl'

export { bytesToHex, concatBytes, hexToBytes, sha256, utf8ToBytes }

const utf8Decoder = new TextDecoder()

export function bytesToUtf8(bytes) {
  return utf8Decoder.decode(bytes)
}

export function toBytes(value) {
  return typeof value === 'string' ? utf8ToBytes(value) : value
}

export function randomBytes(length) {
  return globalThis.crypto.getRandomValues(new Uint8Array(length))
}

// Uniform integer in [0, max). Rejection sampling avoids modulo bias.
export function randomInt(max) {
  if (!Number.isInteger(max) || max < 1 || max > 2 ** 32) {
    throw new RangeError('max must be an integer between 1 and 2^32')
  }
  const limit = 2 ** 32 - (2 ** 32 % max)
  const sample = new Uint32Array(1)
  do {
    globalThis.crypto.getRandomValues(sample)
  } while (sample[0] >= limit)
  return sample[0] % max
}

// Generate random nonce for secretbox (24 bytes)
export function randNonce() {
  return randomBytes(NonceSize)
}

// Generate random side ID (8 bytes hex)
export function randSideID() {
  return randHex(8)
}

// Generate random hex string from the given number of bytes
export function randHex(length) {
  return bytesToHex(randomBytes(length))
}

// HKDF-SHA256 key derivation; returns a Uint8Array
export function hkdf(ikm, salt, info, length) {
  return nobleHkdf(sha256, toBytes(ikm), toBytes(salt ?? ''), toBytes(info ?? ''), length)
}

// Secretbox seal (encrypt)
export function secretboxSeal(msg, nonce, key) {
  return nacl.secretbox(msg, nonce, key)
}

// Secretbox open (decrypt)
export function secretboxOpen(box, nonce, key) {
  return nacl.secretbox.open(box, nonce, key)
}

export const NonceSize = 24
export const SecretboxOverhead = 16
