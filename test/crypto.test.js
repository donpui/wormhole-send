import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { bytesToHex, hkdf, randHex, randomInt, sha256, toBytes } from '../src/crypto.js'
import { derivePhaseKey, deriveTransitKey } from '../src/wormhole.js'

const nodeHkdf = (key, info) =>
  Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), info, 32)).toString('hex')

test('sha256 and hkdf match Node crypto', () => {
  assert.equal(bytesToHex(sha256(toBytes('ąbc'))), crypto.createHash('sha256').update('ąbc').digest('hex'))
  const key = crypto.randomBytes(32)
  assert.equal(bytesToHex(hkdf(key, null, 'info', 32)), nodeHkdf(key, 'info'))
  assert.equal(bytesToHex(deriveTransitKey(key, 'app')), nodeHkdf(key, 'app/transit-key'))
})

test('phase key matches an independent Node crypto derivation', () => {
  const key = crypto.randomBytes(32)
  const digest = value => crypto.createHash('sha256').update(value).digest()
  const info = Buffer.concat([Buffer.from('wormhole:phase:'), digest('side'), digest('0')])
  assert.equal(bytesToHex(derivePhaseKey(key, 'side', '0')), nodeHkdf(key, info))
})

test('random helpers stay in range', () => {
  assert.match(randHex(8), /^[0-9a-f]{16}$/)
  const seen = new Set(Array.from({ length: 500 }, () => randomInt(3)))
  assert.deepEqual([...seen].sort(), [0, 1, 2])
  assert.throws(() => randomInt(0), RangeError)
})
