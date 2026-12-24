import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { Client, receive, sendFile } from '../src/index.js'
import { startMailbox, startRelay } from './servers.js'

const CODE = '7-guitar-revenge'

// Two peer connections that find each other by the id in their descriptions.
function fakeWebRTC({ reachable = true } = {}) {
  const peers = new Map()
  const stats = { created: 0, closed: 0 }
  class Channel extends EventTarget {
    readyState = 'connecting'
    bufferedAmount = 0
    send(bytes) {
      const data = new Uint8Array(bytes).buffer
      queueMicrotask(() => this.other.dispatchEvent(new MessageEvent('message', { data })))
    }
    close() {
      for (const end of [this, this.other]) {
        if (!end || end.readyState === 'closed') continue
        end.readyState = 'closed'
        setTimeout(() => end.dispatchEvent(new Event('close')))
      }
    }
  }
  const create = () => {
    const id = String(++stats.created)
    const channel = new Channel()
    const pc = Object.assign(new EventTarget(), {
      channel,
      iceGatheringState: 'complete',
      connectionState: 'new',
      createDataChannel: () => channel,
      createOffer: async () => ({ type: 'offer', sdp: id }),
      createAnswer: async () => ({ type: 'answer', sdp: id }),
      async setLocalDescription(description) { pc.localDescription = description },
      async setRemoteDescription({ type, sdp }) {
        if (!peers.has(sdp)) throw new Error('bad description')
        if (type !== 'answer' || !reachable) return
        channel.other = peers.get(sdp).channel
        channel.other.other = channel
        for (const end of [channel, channel.other]) {
          end.readyState = 'open'
          setTimeout(() => end.dispatchEvent(new Event('open')))
        }
      },
      close() { stats.closed++; channel.close() }
    })
    peers.set(id, pc)
    return pc
  }
  return { create, stats }
}

async function transfer(t, { sender = null, receiver = null, relay: relayOptions, size = 300_000 }) {
  let relayed = 0
  const mailbox = startMailbox()
  const relay = startRelay(bytes => { relayed += bytes.length; return bytes })
  t.after(() => { mailbox.close(); relay.close() })
  const client = createPeerConnection => new Client({
    rendezvousURL: mailbox.url,
    transitRelayURL: relayOptions?.broken ? 'ws://127.0.0.1:1' : relay.url,
    createPeerConnection
  })
  const data = randomBytes(size)
  const routes = []
  const onRoute = route => routes.push(route)
  const sending = sendFile(client(sender), new Blob([data]), { name: 'a', code: CODE, onRoute })
  const incoming = await receive(client(receiver), CODE, { onRoute })
  const parts = []
  await incoming.save(async chunks => { for await (const chunk of chunks) parts.push(chunk) })
  const { result } = await sending
  assert.ifError(result.Error)
  assert.ok(data.equals(Buffer.concat(parts)))
  return { routes, relayed }
}

test('a file goes directly when both sides allow it', async t => {
  const { create, stats } = fakeWebRTC()
  const { routes, relayed } = await transfer(t, { sender: create, receiver: create })
  assert.deepEqual(routes, ['direct', 'direct'])
  assert.ok(relayed < 1000, 'only handshakes may pass the relay')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(stats, { created: 2, closed: 2 })
})

test('no direct connection starts unless both sides allow it', async t => {
  for (const side of ['sender', 'receiver']) {
    const { create, stats } = fakeWebRTC()
    const { routes } = await transfer(t, { [side]: create })
    assert.deepEqual(routes, ['relay', 'relay'])
    assert.equal(stats.created, 0)
  }
})

test('addresses are not shared before the file is accepted', async t => {
  const mailbox = startMailbox()
  const relay = startRelay()
  t.after(() => { mailbox.close(); relay.close() })
  const { create, stats } = fakeWebRTC()
  const client = new Client({ rendezvousURL: mailbox.url, transitRelayURL: relay.url, createPeerConnection: create })
  const sending = sendFile(client, new Blob(['data']), { name: 'a', code: CODE })
  const incoming = await receive(client, CODE)
  assert.equal(stats.created, 0)
  await incoming.reject()
  assert.match((await sending).result.Error.message, /transfer rejected/)
  assert.equal(stats.created, 0)
})

test('a direct transfer works when the relay is down', async t => {
  const { create } = fakeWebRTC()
  const { routes } = await transfer(t, { sender: create, receiver: create, relay: { broken: true } })
  assert.deepEqual(routes, ['direct', 'direct'])
})

test('cancelling a direct transfer stops both sides', async t => {
  const mailbox = startMailbox()
  const relay = startRelay()
  t.after(() => { mailbox.close(); relay.close() })
  const { create, stats } = fakeWebRTC()
  const client = new Client({ rendezvousURL: mailbox.url, transitRelayURL: relay.url, createPeerConnection: create })
  const cancel = new AbortController()
  const sending = sendFile(client, new Blob([randomBytes(2_000_000)]), { name: 'a', code: CODE })
  const incoming = await receive(client, CODE, { signal: cancel.signal })
  await assert.rejects(incoming.save(async chunks => {
    for await (const chunk of chunks) if (chunk) cancel.abort(new Error('cancelled'))
  }), /cancelled/)
  assert.equal((await sending).result.OK, false)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(stats.closed, 2)
})

test('the relay takes over when a direct connection fails', { timeout: 15_000 }, async t => {
  const blocked = fakeWebRTC({ reachable: false }).create
  const working = fakeWebRTC().create
  const off = () => { throw new Error('turned off') }
  const results = await Promise.all([
    transfer(t, { sender: blocked, receiver: blocked }),
    transfer(t, { sender: working, receiver: off }),
    transfer(t, { sender: off, receiver: working })
  ])
  for (const { routes } of results) assert.deepEqual(routes, ['relay', 'relay'])
})
