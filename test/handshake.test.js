import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, RendezvousClient, sendText, receive } from '../src/index.js'
import { ClientProtocol, nameplateFromCode } from '../src/wormhole.js'
import { startMailbox } from './servers.js'

const code = '7-guitar-revenge'

test('both directions reject incomplete codes before connecting', async () => {
  const client = new Client({ rendezvousURL: 'invalid' })
  for (const bad of [null, 7, '', '7', '7-', '-word', '7- ', '7-a-', '7--b', 'x-word', '1'.repeat(41) + '-word']) {
    await assert.rejects(receive(client, bad), /invalid wormhole code/)
    const { result } = await sendText(client, 'never sent', { code: bad })
    assert.match(result.Error.message, /invalid wormhole code/)
  }
  assert.equal(nameplateFromCode('0-secret'), '0')
  assert.equal(nameplateFromCode('123-žodis-other'), '123')
})

function pair(t, sender = {}, receiver = {}) {
  const mailbox = startMailbox()
  t.after(() => mailbox.close())
  const client = options => new Client({ rendezvousURL: mailbox.url, ...options })
  const signal = AbortSignal.timeout(2000)
  return Promise.all([
    sendText(client(sender), 'hello', { code, signal }),
    receive(client(receiver), code, { signal }).catch(error => error)
  ])
}

for (const role of ['sender', 'receiver']) {
  for (const [label, verifierOk] of [
    ['sync false', () => false],
    ['async false', async () => false],
    ['non-boolean', async () => 'yes'],
    ['exception', () => { throw new Error('local verifier error') }],
    ['rejection', async () => { throw new Error('local verifier error') }]
  ]) {
    test(role + ' fails closed on ' + label, async t => {
      const [{ result }, incoming] = await pair(t, role === 'sender' ? { verifierOk } : {}, role === 'receiver' ? { verifierOk } : {})
      assert.equal(result.OK, false)
      assert.ok(incoming instanceof Error)
      const [local, remote] = role === 'sender' ? [result.Error, incoming] : [incoming, result.Error]
      assert.match(local.message, /rejected verification|local verifier error/)
      assert.match(remote.message, /rejected verification/)
      assert.doesNotMatch(remote.message, /local verifier error/)
    })
  }
}

test('both async checks must approve the same verifier', async t => {
  const checks = []
  const verifierOk = async value => {
    await new Promise(resolve => setTimeout(resolve, 10))
    checks.push(value)
    return true
  }
  const [{ result }, incoming] = await pair(t, { verifierOk }, { verifierOk })
  assert.ifError(result.Error)
  assert.equal(incoming.textData, 'hello')
  assert.equal(checks.length, 2)
  assert.equal(checks[0], checks[1])
})

test('waiting for the other person outlasts the handshake timeout', async t => {
  const mailbox = startMailbox()
  t.after(() => mailbox.close())
  const client = new Client({ rendezvousURL: mailbox.url, handshakeTimeout: 200 })
  const signal = AbortSignal.timeout(5000)
  const sending = sendText(client, 'hello', { code, signal })
  await new Promise(resolve => setTimeout(resolve, 600))
  assert.equal((await receive(client, code, { signal })).textData, 'hello')
  assert.ifError((await sending).result.Error)
})

test('handshake expires when a joined peer goes silent, in either direction', async t => {
  const mailbox = startMailbox()
  t.after(() => mailbox.close())
  const client = new Client({ rendezvousURL: mailbox.url, handshakeTimeout: 40 })
  const signal = AbortSignal.timeout(3000)
  const silentPeer = async code => {
    const rc = new RendezvousClient(mailbox.url, 'silent', client._appID())
    t.after(() => rc.close().catch(() => {}))
    await rc.connect()
    await rc.openMailbox(await rc.attachMailbox(nameplateFromCode(code)))
    await new ClientProtocol(rc, 'silent', client._appID()).writePake(code)
  }
  await silentPeer(code)
  const { result } = await sendText(client, 'hello', { code, signal })
  assert.match(result.Error.message, /timeout waiting for the peer/)
  await silentPeer('8-another-test')
  await assert.rejects(receive(client, '8-another-test', { signal }), /timeout waiting for the peer/)
  assert.throws(() => new Client({ handshakeTimeout: -1 }), /invalid handshake timeout/)
})

test('transfers and cancelling work in browsers without AbortSignal.any', async t => {
  const any = Object.getOwnPropertyDescriptor(AbortSignal, 'any')
  delete AbortSignal.any
  t.after(() => any && Object.defineProperty(AbortSignal, 'any', any))
  assert.equal(AbortSignal.any, undefined)
  const [{ result }, incoming] = await pair(t)
  assert.ifError(result.Error)
  assert.equal(incoming.textData, 'hello')

  // Cancelling while the local verifier check is still open.
  const mailbox = startMailbox()
  t.after(() => mailbox.close())
  const client = new Client({ rendezvousURL: mailbox.url })
  const cancel = new AbortController()
  const asking = new Client({
    rendezvousURL: mailbox.url,
    verifierOk: () => {
      setTimeout(() => cancel.abort(new Error('cancelled here')), 10)
      return new Promise(() => {})
    }
  })
  const [sent] = await Promise.all([
    sendText(asking, 'hello', { code, signal: cancel.signal }),
    receive(client, code, { signal: AbortSignal.timeout(3000) }).catch(() => {})
  ])
  assert.match(sent.result.Error.message, /cancelled here/)
})

function mailbox() {
  return new RendezvousClient('unused', 'local', 'app')
}

function deliver(rc, phase, body = '00') {
  rc._onMessage(JSON.stringify({ type: 'message', side: 'peer', phase, body }))
}

test('frame and session budgets stop even repeated controls and wake readers', async () => {
  for (const [frame, count] of [[' '.repeat(4194305), 1], ['{}', 129], ['{}'.padEnd(4194304), 5]]) {
    const rc = mailbox()
    const reader = rc.msgChan()[Symbol.asyncIterator]()
    const pending = reader.next()
    for (let i = 0; i < count; i++) rc._onMessage(frame)
    await assert.rejects(pending, /message limit/)
    assert.equal(rc.closed, true)
  }
})

test('the mailbox drops duplicates and aborts on queue overflow', async () => {
  const rc = mailbox()
  deliver(rc, '0')
  deliver(rc, '0')
  assert.equal(rc.mailboxQueue.length, 1)
  for (let i = 1; i <= 16; i++) deliver(rc, String(i))
  assert.equal(rc.closed, true)
  assert.equal(rc.mailboxQueue.length, 0)
  assert.equal(rc.seenMailboxMessages.size, 0)
  await assert.rejects(rc.msgChan()[Symbol.asyncIterator]().next(), /queue limit/)
})

test('the handshake bounds pending phases and discards abandoned state', async () => {
  const rc = mailbox()
  rc.addMessage = async () => {}
  const p = new ClientProtocol(rc, 'local', 'app')
  await p.writePake(code)
  const state = p.spake
  const pending = assert.rejects(p.readPake(), /pending phase limit/)
  for (let i = 0; i <= 16; i++) {
    deliver(rc, String(i))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  await pending
  assert.equal(p.spake, null)
  if (state.password) {
    assert.ok(state.password.every(byte => byte === 0))
    assert.equal(state.x, undefined)
    assert.equal(state.w, undefined)
  }
})

test('reordered phases are buffered and delivered once in numeric order', async () => {
  const rc = mailbox()
  const p = new ClientProtocol(rc, 'local', 'app')
  for (const phase of ['1', 'version', '0', 'pake']) deliver(rc, phase)
  for (const phase of ['pake', 'version', '0', '1']) {
    assert.equal((await p._nextProtocolMessage(phase)).phase, phase)
  }
  assert.equal(p.pendingProtocolMessages.size, 0)
})
