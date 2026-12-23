import assert from 'node:assert/strict'
import test from 'node:test'
import { ClientProtocol } from '../src/wormhole.js'

class MemoryRendezvous {
  constructor(side) {
    this.side = side
    this.peer = null
    this.queue = []
    this.waiters = []
    this.closed = false
  }

  addMessage(phase, body) {
    const message = { type: 'message', side: this.side, phase, body }
    if (this.peer.waiters.length) this.peer.waiters.shift()(message)
    else this.peer.queue.push(message)
  }

  msgChan() {
    const self = this
    return {
      async *[Symbol.asyncIterator]() {
        while (!self.closed) {
          const message = self.queue.length
            ? self.queue.shift()
            : await new Promise(resolve => self.waiters.push(resolve))
          if (message.type === 'close') return
          yield message
        }
      }
    }
  }
}

test('Magic Wormhole PAKE, version, and text offer agree in memory', async () => {
  const appID = 'lothar.com/wormhole/text-or-file-xfer'
  const code = '7-correct-horse-battery-staple'
  const rendezvousA = new MemoryRendezvous('aaaa')
  const rendezvousB = new MemoryRendezvous('bbbb')
  rendezvousA.peer = rendezvousB
  rendezvousB.peer = rendezvousA

  const protocolA = new ClientProtocol(rendezvousA, 'aaaa', appID)
  const protocolB = new ClientProtocol(rendezvousB, 'bbbb', appID)

  await Promise.all([protocolA.writePake(code), protocolB.writePake(code)])
  const [keyA, keyB] = await Promise.all([protocolA.readPake(), protocolB.readPake()])
  assert.deepEqual(keyA, keyB)

  await Promise.all([protocolA.writeVersion(), protocolB.writeVersion()])
  await Promise.all([protocolA.readVersion(), protocolB.readVersion()])

  const collector = await protocolB.collect('offer')
  await protocolA.writeAppData({ offer: { message: 'hello from JavaScript' } })
  assert.deepEqual(await collector.waitFor('offer'), { message: 'hello from JavaScript' })
  collector.close()
})
