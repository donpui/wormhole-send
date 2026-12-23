import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { MAX_LENGTH, qrCode } from '../web/qr.js'

const digest = text => createHash('sha256').update(qrCode(text).map(row => row.map(Number).join('')).join('\n')).digest('hex').slice(0, 16)

// These outputs were read back with jsQR and match the qrcode package.
test('makes known QR codes', () => {
  assert.equal(digest('https://send.boringapp.lt/#7-guitar-volcano'), '0defe7a208974d85')
  assert.equal(digest('x'.repeat(400)), '3ed4282a72f331b1') // several blocks and a version number
})

test('picks the smallest size and refuses links that are too long', () => {
  assert.equal(qrCode('x'.repeat(14)).length, 21)
  assert.equal(qrCode('x'.repeat(15)).length, 25)
  assert.equal(qrCode('x'.repeat(MAX_LENGTH)).length, 97)
  assert.throws(() => qrCode('x'.repeat(MAX_LENGTH + 1)), RangeError)
})
