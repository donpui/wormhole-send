// Receive functionality - converted from Go recv.go
import { bytesToHex, randSideID, sha256, utf8ToBytes } from './crypto.js'
import { RendezvousClient } from './rendezvous.js'
import { connectTransit, makeTransitMessage } from './transit.js'
import { 
  ClientProtocol,
  abortable,
  deriveTransitKey,
  nameplateFromCode,
  notifyCancelled,
  errDecryptFailed
} from './wormhole.js'

// TransferType matching Go TransferType
export const TransferType = {
  TransferFile: 1,
  TransferDirectory: 2,
  TransferText: 3
}

// IncomingMessage matching Go IncomingMessage
export class IncomingMessage {
  constructor() {
    this.Name = ''
    this.Type = TransferType.TransferText
    this.TransferBytes = 0
    this.TransferBytes64 = BigInt(0)
    this.UncompressedBytes = 0
    this.UncompressedBytes64 = BigInt(0)
    this.FileCount = 0
    
    this.textReader = null
    this.transferInitialized = false
    this.acceptTransfer = null
    this.rejectTransfer = null
  }

  // Read - reads the decrypted contents
  // Returns bytes read or null for EOF (Node.js stream style)
  read(p) {
    switch (this.Type) {
      case TransferType.TransferText:
        return this.readText(p)
      case TransferType.TransferFile:
        throw new Error('use save() to receive a file')
      default:
        throw new Error(`unknown Receiver type ${this.Type}`)
    }
  }

  readText(p) {
    if (!this.textData) {
      return 0 // EOF
    }
    // For text, just copy to buffer
    const textBytes = utf8ToBytes(this.textData)
    const toCopy = Math.min(p.length, textBytes.length - this.textOffset)
    if (toCopy > 0) {
      p.set(textBytes.subarray(this.textOffset, this.textOffset + toCopy))
      this.textOffset += toCopy
    }
    // Return bytes read (Node.js Read style)
    // If at EOF and nothing read, return null or 0
    if (this.textOffset >= textBytes.length && toCopy === 0) {
      return null // EOF
    }
    return toCopy
  }

  // Accepts a file offer and calls write(chunks) with an async iterable of
  // Uint8Array chunks. The sender is told that the file arrived only once write
  // has read them all and resolved, so finish storing the file inside it. If it
  // stops early or throws, the transfer fails on both sides.
  async save(write) {
    this._startTransfer()
    await this.acceptTransfer(write)
  }

  // Rejects an incoming file. Must be called instead of save().
  async reject() {
    this._startTransfer()
    await this.rejectTransfer()
  }

  _startTransfer() {
    if (this.Type !== TransferType.TransferFile) throw new Error('not a file transfer')
    if (this.transferInitialized) throw new Error('the transfer was already accepted or rejected')
    this.transferInitialized = true
  }
}

// Receive - receives a message sent by a wormhole client. Aborting
// options.signal cancels the wait and any file transfer that follows;
// options.onRoute hears 'direct' or 'relay' once a file's way is chosen.
export async function receive(client, code, options = {}) {
  const sideID = randSideID()
  const appID = client._appID()
  const rc = new RendezvousClient(client._url(), sideID, appID)

  let clientProto

  const run = async () => {
    await rc.connect()
    const nameplate = nameplateFromCode(code)
    const mailbox = await rc.attachMailbox(nameplate)
    await rc.openMailbox(mailbox)

    clientProto = new ClientProtocol(rc, sideID, appID, client.createPeerConnection)

    await clientProto.writePake(code)
    await clientProto.readPake()

    await clientProto.writeVersion()
    await clientProto.readVersion()

    if (client.verifierOk) {
      const verifier = clientProto.verifier()
      const verifierHex = bytesToHex(verifier)
      if (!client.verifierOk(verifierHex)) {
        const errMsg = 'receiver rejected verification check, abandoned transfer'
        await clientProto.writeAppData({ error: errMsg })
        throw new Error(errMsg)
      }
    }

    const collector = await clientProto.collect('offer', 'transit', 'direct')
    const offer = await collector.waitFor('offer')
    if (!offer.file || !clientProto.allowsDirect()) collector.close()

    const fr = new IncomingMessage()

    if (offer.message !== undefined) {
      const answer = {
        answer: {
          message_ack: 'ok'
        }
      }

      await clientProto.writeAppData(answer)
      await rc.close('happy')

      const text = offer.message
      const textBytes = utf8ToBytes(text).length
      fr.Type = TransferType.TransferText
      fr.TransferBytes = textBytes
      fr.TransferBytes64 = BigInt(textBytes)
      fr.UncompressedBytes = textBytes
      fr.UncompressedBytes64 = BigInt(textBytes)
      fr.textData = text
      fr.textOffset = 0
      
      return fr
    }

    // Tell the sender why instead of leaving it waiting for an answer.
    const refuse = async message => {
      await clientProto.writeAppData({ error: message })
      throw new Error(message)
    }

    if (offer.file === undefined) await refuse('only text and single files are supported')
    const { filename, filesize } = offer.file
    if (typeof filename !== 'string' || !Number.isSafeInteger(filesize) || filesize < 0) {
      await refuse('invalid file offer')
    }
    if (!client.transitRelayURL) await refuse('receiver has no transit relay configured')

    fr.Type = TransferType.TransferFile
    fr.Name = filename
    fr.TransferBytes = filesize
    fr.TransferBytes64 = BigInt(filesize)
    fr.UncompressedBytes = filesize
    fr.UncompressedBytes64 = BigInt(filesize)
    fr.FileCount = 1

    await clientProto.writeAppData({ transit: makeTransitMessage(client._relayAddr()) })

    fr.acceptTransfer = write => receiveFile(client, rc, clientProto, collector, filesize, write, options)
    fr.rejectTransfer = async () => {
      try {
        await clientProto.writeAppData({ error: 'transfer rejected' })
      } finally {
        await rc.close('errory')
      }
    }
    return fr
  }

  try {
    return await abortable(run(), options.signal)
  } catch (error) {
    await notifyCancelled(clientProto, options.signal)
    await rc.close(error === errDecryptFailed ? 'scary' : 'errory').catch(() => {})
    throw error
  }
}

async function receiveFile(client, rc, protocol, collector, filesize, write, options) {
  let connection
  let mood = 'errory'
  try {
    await protocol.writeAppData({ answer: { file_ack: 'ok' } })
    const transitKey = deriveTransitKey(protocol.sharedKey, client._appID())
    connection = await connectTransit(client._transitURL(), transitKey, 'receiver', options.signal, {
      expectedBytes: filesize,
      // Only now, after the user accepted, does the sender get our addresses.
      openDirect: protocol.directOpener(collector, true),
      onRoute: options.onRoute
    })

    const hash = sha256.create()
    let received = 0
    await write((async function* () {
      while (received < filesize) {
        const chunk = await connection.readRecord()
        received += chunk.length
        if (received > filesize) throw new Error('sender sent more data than it offered')
        hash.update(chunk)
        yield chunk
      }
    })())
    if (received !== filesize) throw new Error('the file was not read to the end')

    await connection.writeJSON({ ack: 'ok', sha256: bytesToHex(hash.digest()) })
    await connection.closeAfterPeer()
    mood = 'happy'
  } finally {
    connection?.close()
    await rc.close(mood).catch(() => {})
  }
}
