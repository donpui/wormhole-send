import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { Client, TransferType, receive, sendFile, sendText } from '../src/index.js'
import { startMailbox, startRelay } from './servers.js'

const CODE = '7-guitar-revenge'

async function setup(t, tamper) {
  const [mailbox, relay] = await Promise.all([startMailbox(), startRelay(tamper)])
  t.after(() => { mailbox.close(); relay.close() })
  return new Client({ rendezvousURL: mailbox.url, transitRelayURL: relay.url })
}

async function collect(incoming) {
  const parts = []
  await incoming.save(async chunks => { for await (const chunk of chunks) parts.push(chunk) })
  return Buffer.concat(parts)
}

const send = (client, data, options) =>
  sendFile(client, new Blob([data]), { name: 'data.bin', code: CODE, ...options })

for (const size of [0, 1, 16368, 16369, 1_000_000]) {
  test(`sends a ${size}-byte file`, async t => {
    const client = await setup(t)
    const data = randomBytes(size)
    let progress = 0n
    const sending = send(client, data, { progressFunc: sent => { progress = sent } })
    const incoming = await receive(client, CODE)
    assert.equal(incoming.Type, TransferType.TransferFile)
    assert.equal(incoming.Name, 'data.bin')
    assert.equal(incoming.TransferBytes, size)
    assert.ok(data.equals(await collect(incoming)))
    const { result } = await sending
    assert.ifError(result.Error)
    assert.equal(result.OK, true)
    assert.equal(progress, BigInt(size))
    await assert.rejects(incoming.save(async () => {}), /already accepted/)
  })
}

test('text still works with an allocated code', async t => {
  const client = await setup(t)
  let received
  const { result } = await sendText(client, 'labas ąčę', { onCode: code => { received = receive(client, code) } })
  assert.ifError(result.Error)
  assert.equal((await received).textData, 'labas ąčę')
})

test('rejecting a file tells the sender', async t => {
  const client = await setup(t)
  const sending = send(client, 'data')
  await (await receive(client, CODE)).reject()
  assert.match((await sending).result.Error.message, /transfer rejected/)
})

test('a wrong code fails on both sides', async t => {
  const client = await setup(t)
  const sending = send(client, 'data')
  await assert.rejects(receive(client, '7-guitar-wrong'), /decrypt/)
  assert.match((await sending).result.Error.message, /decrypt/)
})

test('a corrupted record is detected and never acknowledged', async t => {
  // Forwarded: two handshakes and "go", then records.
  const client = await setup(t, (bytes, index) => {
    if (index === 5) bytes[bytes.length - 1] ^= 1
    return bytes
  })
  const sending = send(client, randomBytes(100_000))
  await assert.rejects(collect(await receive(client, CODE)), /decrypt transit record/)
  assert.equal((await sending).result.OK, false)
})

test('a dropped connection fails on both sides', async t => {
  const client = await setup(t, (bytes, index) => index < 5 ? bytes : null)
  const sending = send(client, randomBytes(100_000))
  await assert.rejects(collect(await receive(client, CODE)), /closed/)
  assert.equal((await sending).result.OK, false)
})

test('stopping early aborts the transfer', async t => {
  const client = await setup(t)
  const sending = send(client, randomBytes(100_000))
  const incoming = await receive(client, CODE)
  await assert.rejects(incoming.save(async chunks => {
    for await (const chunk of chunks) { assert.ok(chunk.length); break }
  }), /not read to the end/)
  assert.equal((await sending).result.OK, false)
})

test('a receiver without a relay tells the sender', async t => {
  const client = await setup(t)
  const sending = send(client, 'data')
  await assert.rejects(receive(new Client({ rendezvousURL: client.rendezvousURL }), CODE), /no transit relay/)
  assert.match((await sending).result.Error.message, /no transit relay/)
})

test('cancelling while waiting for the receiver stops the sender', async t => {
  const client = await setup(t)
  const { result } = await send(client, 'data', { signal: AbortSignal.timeout(50) })
  assert.equal(result.OK, false)
  assert.equal(result.Error.name, 'TimeoutError')
})

test('cancelling after the offer tells the receiver', async t => {
  const client = await setup(t)
  const cancel = new AbortController()
  const sending = sendFile(client, new Blob(['data']), { name: 'a', code: CODE, signal: cancel.signal })
  const offered = await receive(client, CODE)
  cancel.abort(new Error('cancelled'))
  assert.match((await sending).result.Error.message, /cancelled/)
  assert.equal(offered.Type, TransferType.TransferFile)
})

test('cancelling mid-transfer fails on both sides', async t => {
  const client = await setup(t)
  const cancel = new AbortController()
  const sending = send(client, randomBytes(1_000_000))
  const incoming = await receive(client, CODE, { signal: cancel.signal })
  await assert.rejects(incoming.save(async chunks => {
    for await (const chunk of chunks) if (chunk) cancel.abort(new Error('cancelled'))
  }), /cancelled/)
  assert.equal((await sending).result.OK, false)
})

test('the sender is not told "sent" when storing the file fails at the very end', async t => {
  const client = await setup(t)
  const sending = send(client, randomBytes(100_000))
  const incoming = await receive(client, CODE)
  await assert.rejects(incoming.save(async chunks => {
    for await (const chunk of chunks) assert.ok(chunk.length)
    throw new Error('disk full')
  }), /disk full/)
  assert.equal((await sending).result.OK, false)
})

test('a relay that floods the receiver is cut off', async t => {
  const client = await setup(t, (bytes, index) => index === 4 ? Buffer.alloc(3_000_000) : bytes)
  const sending = send(client, randomBytes(100_000))
  await assert.rejects(collect(await receive(client, CODE)), /more data than expected/)
  assert.equal((await sending).result.OK, false)
})
