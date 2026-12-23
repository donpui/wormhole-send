import assert from 'node:assert/strict'
import test from 'node:test'
import { safeName } from '../web/save.js'

test('safeName shows the real file type and removes paths', () => {
  assert.equal(safeName('invoice\u202efdp.exe'), 'invoicefdp.exe') // would display as invoiceexe.pdf
  assert.equal(safeName('a\u0000b\n.txt'), 'ab.txt')
  assert.equal(safeName('../../etc/passwd'), '.._.._etc_passwd')
  assert.equal(safeName('C:\\x.txt'), 'C__x.txt')
  assert.equal(safeName(' \u200b '), 'file')
  assert.equal(safeName('Ąžuolas – kopija 📄.pdf'), 'Ąžuolas – kopija 📄.pdf')
})
