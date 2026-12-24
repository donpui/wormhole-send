// Magic Wormhole Transit over a WebSocket relay, or over a direct channel where
// both peers offer one. Works in browsers and Node 22+.
// The relay bridges WebSocket and TCP clients, so a peer that only speaks TCP
// (such as the Python CLI) can join through the relay's TCP port.
import nacl from 'tweetnacl'
import {
  NonceSize,
  SecretboxOverhead,
  bytesToHex,
  bytesToUtf8,
  concatBytes,
  hkdf,
  randSideID,
  secretboxOpen,
  secretboxSeal,
  utf8ToBytes
} from './crypto.js'

const CONNECT_TIMEOUT = 60_000
// Some networks never let a direct connection through; the relay then takes over.
const DIRECT_HEAD_START = 6_000
const DIRECT_TIMEOUT = 15_000
const CLOSE_TIMEOUT = 2_000
const MAX_RECORD_SIZE = 16 * 1024 * 1024
// Room for handshakes, and for record overhead on top of a tenth of the file.
const SPARE_BYTES = 1024 * 1024
const HIGH_WATER_MARK = 8 * 1024 * 1024

// Plaintext bytes per record; the sealed box is then exactly 16 KiB.
export const RECORD_PAYLOAD_SIZE = 16 * 1024 - SecretboxOverhead

const derive = (transitKey, purpose) => hkdf(transitKey, null, purpose, 32)

const handshake = (transitKey, role) =>
  utf8ToBytes(`transit ${role} ${bytesToHex(derive(transitKey, `transit_${role}`))} ready\n\n`)

// relayAddress is the relay's TCP "host:port", advertised for TCP-only peers.
export function makeTransitMessage(relayAddress) {
  const hints = []
  if (relayAddress) {
    const match = /^\[?(.+?)\]?:(\d+)$/.exec(relayAddress)
    if (!match) throw new Error(`invalid transit relay address: ${relayAddress}`)
    hints.push({
      type: 'relay-v1',
      hints: [{ type: 'direct-tcp-v1', priority: 0, hostname: match[1], port: Number(match[2]) }]
    })
  }
  return { 'abilities-v1': [{ type: 'relay-v1' }], 'hints-v1': hints }
}

// Presents a message-based WebSocket, or anything like one, as an ordered byte
// stream. `name` is for errors.
class ByteStream {
  constructor(ws, name, maxBytes) {
    this.name = name
    this.allowance = maxBytes
    this.chunks = []
    this.available = 0
    this.error = null
    this.wake = null
    this.ws = ws
    this.ws.binaryType = 'arraybuffer'
    this.closed = new Promise(resolve => {
      this.ws.addEventListener('close', () => {
        this._fail(new Error(`${name} closed`))
        resolve()
      }, { once: true })
    })
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true })
      this.ws.addEventListener('close', () => reject(this.error), { once: true })
    })
    this.opened.catch(() => {})
    this.ws.addEventListener('error', () => {
      this._fail(new Error(`${name} failed`))
    })
    this.ws.addEventListener('message', ({ data }) => {
      if (this.error) return
      const bytes = typeof data === 'string' ? utf8ToBytes(data) : new Uint8Array(data)
      // Browsers can't slow a WebSocket down, so unread data piles up in memory.
      this.allowance -= bytes.length
      if (this.allowance < 0) return this.abort(new Error(`received more data than expected from ${name}`))
      this.chunks.push(bytes)
      this.available += bytes.length
      this.wake?.()
    })
  }

  _fail(error) {
    this.error ??= error
    this.wake?.()
  }

  async read(length) {
    while (this.available < length) {
      if (this.error) throw this.error
      await new Promise(resolve => { this.wake = resolve })
      this.wake = null
    }

    const out = new Uint8Array(length)
    let offset = 0
    while (offset < length) {
      const chunk = this.chunks[0]
      const part = chunk.subarray(0, length - offset)
      out.set(part, offset)
      offset += part.length
      if (part.length === chunk.length) this.chunks.shift()
      else this.chunks[0] = chunk.subarray(part.length)
    }
    this.available -= length
    return out
  }

  async write(bytes) {
    await this.ws.drain?.()
    // WebSocket has no drain event, so bufferedAmount has to be polled.
    while (!this.error && this.ws.bufferedAmount > HIGH_WATER_MARK) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    if (this.error) throw this.error
    this.ws.send(bytes)
  }

  // Bytes accepted by write() that have not left this device yet.
  get unsent() {
    return this.error ? 0 : this.ws.bufferedAmount
  }

  async expect(expected, what) {
    const received = await this.read(expected.length)
    if (!nacl.verify(received, expected)) throw new Error(`unexpected ${what} from ${this.name}`)
  }

  // Abandons the connection, making pending reads and writes throw `error`.
  abort(error) {
    this._fail(error)
    this.ws.close()
  }
}

// Encrypted, ordered records on top of a connected stream.
export class TransitConnection {
  constructor(socket, transitKey, role) {
    const peer = role === 'sender' ? 'receiver' : 'sender'
    this.socket = socket
    this.writeKey = derive(transitKey, `transit_record_${role}_key`)
    this.readKey = derive(transitKey, `transit_record_${peer}_key`)
    this.nextWrite = 0n
    this.nextRead = 0n
  }

  async writeRecord(payload) {
    const nonce = encodeNonce(this.nextWrite++)
    const box = secretboxSeal(payload, nonce, this.writeKey)
    const header = new Uint8Array(4)
    new DataView(header.buffer).setUint32(0, NonceSize + box.length)
    await this.socket.write(concatBytes(header, nonce, box))
  }

  async readRecord() {
    const header = await this.socket.read(4)
    const length = new DataView(header.buffer).getUint32(0)
    if (length < NonceSize + SecretboxOverhead || length > MAX_RECORD_SIZE) {
      throw new Error(`invalid transit record length: ${length}`)
    }

    const record = await this.socket.read(length)
    const nonce = record.subarray(0, NonceSize)
    if (!nacl.verify(nonce, encodeNonce(this.nextRead++))) {
      throw new Error('received out-of-order transit record')
    }
    const payload = secretboxOpen(record.subarray(NonceSize), nonce, this.readKey)
    if (!payload) throw new Error('decrypt transit record failed')
    return payload
  }

  async writeJSON(value) {
    await this.writeRecord(utf8ToBytes(JSON.stringify(value)))
  }

  async readJSON() {
    return JSON.parse(bytesToUtf8(await this.readRecord()))
  }

  close() {
    this.socket.ws.close()
  }

  // Lets the peer read our final record and hang up before we do.
  async closeAfterPeer() {
    let timer
    await Promise.race([
      this.socket.closed,
      new Promise(resolve => { timer = setTimeout(resolve, CLOSE_TIMEOUT) })
    ])
    clearTimeout(timer)
    this.close()
  }
}

function encodeNonce(counter) {
  const nonce = new Uint8Array(NonceSize)
  new DataView(nonce.buffer).setBigUint64(NonceSize - 8, counter)
  return nonce
}

// Greets the peer. A sender may be connected twice and then says "go" on the one
// it picks, so a receiver is ready only once it has heard that.
function join(stream, transitKey, role, timeout, message, greet) {
  const timer = setTimeout(() => stream.abort(new Error(message)), timeout)
  const run = async () => {
    try {
      await stream.opened
      await greet?.()
      const peer = role === 'sender' ? 'receiver' : 'sender'
      await stream.write(handshake(transitKey, role))
      await stream.expect(handshake(transitKey, peer), `${peer} handshake`)
      if (role === 'receiver') await stream.expect(utf8ToBytes('go\n'), 'sender confirmation')
      return stream
    } catch (error) {
      stream.abort(error)
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
  const ready = run()
  ready.catch(() => {}) // the other connection may do
  return ready
}

function joinRelay(relayURL, transitKey, role, maxBytes) {
  const stream = new ByteStream(new WebSocket(relayURL), `transit relay connection to ${relayURL}`, maxBytes)
  const ready = join(
    stream, transitKey, role, CONNECT_TIMEOUT,
    `timeout waiting for the peer on transit relay ${relayURL}; both sides must use the same relay`,
    async () => {
      const token = bytesToHex(derive(transitKey, 'transit_relay_token'))
      await stream.write(utf8ToBytes(`please relay ${token} for side ${randSideID()}\n`))
      await stream.expect(utf8ToBytes('ok\n'), 'relay response')
    }
  )
  return { stream, ready, route: 'relay' }
}

function joinDirect(openDirect, transitKey, role, maxBytes) {
  try {
    const stream = new ByteStream(openDirect(), 'direct connection', maxBytes)
    const ready = join(stream, transitKey, role, DIRECT_TIMEOUT, 'timeout waiting for the direct connection')
    return { stream, ready, route: 'direct' }
  } catch {
    return null // WebRTC is turned off in this browser
  }
}

// The first path to be ready, but a sender waits a little for the direct one.
async function choose(relay, direct, role) {
  const ready = path => path.ready.then(() => path)
  if (!direct) return ready(relay)
  if (role === 'sender') {
    let timer
    const headStart = new Promise(resolve => { timer = setTimeout(resolve, DIRECT_HEAD_START) })
    const path = await Promise.race([ready(direct).catch(() => null), headStart])
    clearTimeout(timer)
    if (path) return path
  }
  return Promise.any([ready(relay), ready(direct)]).catch(() => ready(relay))
}

// options.expectedBytes is the size of the file this side will receive, if any.
// options.openDirect returns a DirectChannel to try along with the relay.
export async function connectTransit(relayURL, transitKey, role, signal, options = {}) {
  signal?.throwIfAborted()
  const maxBytes = (options.expectedBytes || 0) * 1.1 + SPARE_BYTES
  const relay = joinRelay(relayURL, transitKey, role, maxBytes)
  const direct = options.openDirect ? joinDirect(options.openDirect, transitKey, role, maxBytes) : null
  const paths = direct ? [relay, direct] : [relay]
  // Stays registered for the life of the stream so an abort also stops records.
  const onAbort = () => { for (const { stream } of paths) stream.abort(signal.reason) }
  signal?.addEventListener('abort', onAbort, { once: true })
  Promise.all(paths.map(({ stream }) => stream.closed)).then(() => signal?.removeEventListener('abort', onAbort))

  const chosen = await choose(relay, direct, role)
  try {
    if (role === 'sender') await chosen.stream.write(utf8ToBytes('go\n'))
  } finally {
    for (const path of paths) if (path !== chosen) path.stream.abort(new Error('another connection was chosen'))
  }
  options.onRoute?.(chosen.route)
  return new TransitConnection(chosen.stream, transitKey, role)
}
