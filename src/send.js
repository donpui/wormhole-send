import { bytesToHex, randSideID, sha256, utf8ToBytes } from './crypto.js'
import { RendezvousClient } from './rendezvous.js'
import { RECORD_PAYLOAD_SIZE, connectTransit, makeTransitMessage } from './transit.js'
import {
  ClientProtocol,
  abortable,
  deriveTransitKey,
  nameplateFromCode,
  notifyCancelled,
  errDecryptFailed
} from './wormhole.js'
import { chooseWords } from './wordlist.js'

export class SendResult {
  constructor() {
    this.OK = false
    this.Error = null
  }
}

// Establishes the encrypted mailbox channel, runs `transfer`, then closes it.
// Aborting options.signal cancels at any point.
async function sendWith(client, options, transfer) {
  const sideID = randSideID()
  const appID = client._appID()
  const rc = new RendezvousClient(client._url(), sideID, appID)
  const result = new SendResult()
  let code
  let mood = 'errory'

  let protocol

  const run = async () => {
    await rc.connect()

    if (options.code) {
      code = options.code
      const mailbox = await rc.attachMailbox(nameplateFromCode(code))
      await rc.openMailbox(mailbox)
    } else {
      const nameplate = await rc.createMailbox()
      code = `${nameplate}-${chooseWords(client._wordCount(), client.words)}`
      const mailbox = await rc.attachMailbox(nameplate)
      await rc.openMailbox(mailbox)
    }

    if (options.onCode) options.onCode(code)

    protocol = new ClientProtocol(rc, sideID, appID, client.createPeerConnection)
    await protocol.writePake(code)
    await protocol.readPake()
    await protocol.writeVersion()
    await protocol.readVersion()

    if (client.verifierOk) {
      const verifier = bytesToHex(protocol.verifier())
      if (!client.verifierOk(verifier)) {
        const message = 'sender rejected verification check, abandoned transfer'
        await protocol.writeAppData({ error: message })
        throw new Error(message)
      }
    }

    await transfer(protocol, appID)
  }

  try {
    await abortable(run(), options.signal)
    result.OK = true
    mood = 'happy'
  } catch (error) {
    result.Error = error
    mood = error === errDecryptFailed ? 'scary' : 'errory'
    await notifyCancelled(protocol, options.signal)
  }

  try {
    await rc.close(mood)
  } catch (closeError) {
    if (result.OK) {
      result.OK = false
      result.Error = closeError
    }
  }

  return { code, result }
}

export async function sendText(client, msg, options = {}) {
  return sendWith(client, options, async protocol => {
    await protocol.writeAppData({ offer: { message: msg } })
    const collector = await protocol.collect('answer')
    const answer = await collector.waitFor('answer')
    collector.close()

    if (answer.message_ack !== 'ok') throw new Error('unexpected answer')

    if (options.progressFunc) {
      const size = BigInt(utf8ToBytes(msg).length)
      options.progressFunc(size, size)
    }
  })
}

// Sends a Blob or File. In Node, fs.openAsBlob(path) gives a Blob that is read
// from disk as needed. The name comes from options.name or file.name.
// options.onRoute hears 'direct' or 'relay' once the way is chosen.
export async function sendFile(client, file, options = {}) {
  const relayURL = client._transitURL()
  const filename = options.name || file.name
  if (!filename) throw new Error('sendFile requires a file name: use a File or pass options.name')
  const transit = makeTransitMessage(client._relayAddr())

  return sendWith(client, options, async (protocol, appID) => {
    const collector = await protocol.collect('answer', 'transit', 'direct')
    await protocol.writeAppData({ transit })
    await protocol.writeAppData({ offer: { file: { filename, filesize: file.size } } })
    const answer = await collector.waitFor('answer')
    if (answer.file_ack !== 'ok') throw new Error('unexpected answer')

    const transitKey = deriveTransitKey(protocol.sharedKey, appID)
    const connection = await connectTransit(relayURL, transitKey, 'sender', options.signal, {
      openDirect: protocol.directOpener(collector, false),
      onRoute: options.onRoute
    })
    collector.close()
    try {
      const digest = await sendRecords(connection, file, options.progressFunc)
      const ack = await connection.readJSON()
      if (ack.ack !== 'ok') throw new Error('receiver did not confirm the file')
      if (ack.sha256 && ack.sha256 !== digest) throw new Error('receiver got a file with a different SHA-256')
    } finally {
      connection.close()
    }
  })
}

async function sendRecords(connection, file, progressFunc) {
  const hash = sha256.create()
  const total = BigInt(file.size)
  let sent = 0
  // Counts what has left this device, not what still waits in the socket.
  const report = () => progressFunc?.(BigInt(Math.max(0, sent - connection.socket.unsent)), total)
  // getReader() rather than for-await: Safari cannot iterate streams.
  const reader = file.stream().getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      for (let offset = 0; offset < value.length; offset += RECORD_PAYLOAD_SIZE) {
        const payload = value.subarray(offset, offset + RECORD_PAYLOAD_SIZE)
        hash.update(payload)
        await connection.writeRecord(payload)
        sent += payload.length
        report()
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
  if (sent !== file.size) throw new Error('file size changed while sending')
  while (connection.socket.unsent) {
    await new Promise(resolve => setTimeout(resolve, 50))
    report()
  }
  return bytesToHex(hash.digest())
}
