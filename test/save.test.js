import assert from 'node:assert/strict'
import test from 'node:test'
import { safeName, shortName } from '../web/save.js'

test('safeName shows the real file type and removes paths', () => {
  assert.equal(safeName('invoice\u202efdp.exe'), 'invoicefdp.exe') // would display as invoiceexe.pdf
  assert.equal(safeName('a\u0000b\n.txt'), 'ab.txt')
  assert.equal(safeName('../../etc/passwd'), '.._.._etc_passwd')
  assert.equal(safeName('C:\\x.txt'), 'C__x.txt')
  assert.equal(safeName(' \u200b '), 'file')
  assert.equal(safeName('Ąžuolas – kopija 📄.pdf'), 'Ąžuolas – kopija 📄.pdf')
})

test('shortName keeps the file type in view', () => {
  assert.equal(shortName('photo.jpg'), 'photo.jpg')
  const short = shortName(`${'Annual report '.repeat(20)}.pdf.exe`)
  assert.ok(short.endsWith('.pdf.exe'))
  assert.equal([...short].length, 48)
})
