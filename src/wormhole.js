// Main wormhole client library - converted from Go implementation
import {
  NonceSize,
  SecretboxOverhead,
  bytesToHex,
  bytesToUtf8,
  concatBytes,
  hexToBytes,
  hkdf,
  randNonce,
  secretboxOpen,
  secretboxSeal,
  sha256,
  toBytes,
  utf8ToBytes
} from './crypto.js'
import { DirectChannel } from './direct.js'
import { magicWormhole } from 'web-spake2-js/magic-wormhole'

// Default constants matching Go implementation
export const WormholeCLIAppID = 'lothar.com/wormhole/text-or-file-xfer'
export const DefaultRendezvousURL = 'ws://relay.magic-wormhole.io:4000/v1'

const SECRETBOX_KEY_SIZE = 32

// Client class matching Go Client structure
export class Client {
  constructor(options = {}) {
    this.appID = options.appID || WormholeCLIAppID
    this.rendezvousURL = options.rendezvousURL || DefaultRendezvousURL
    // WebSocket URL of the transit relay this client uses to move file contents.
    this.transitRelayURL = options.transitRelayURL || null
    // TCP "host:port" of that same relay, advertised to peers without WebSocket.
    this.transitRelayAddress = options.transitRelayAddress || null
    this.passPhraseComponentLength = options.passPhraseComponentLength || 2
    // Word list for generated codes; undefined means English.
    this.words = options.words
    this.verifierOk = options.verifierOk || null
    // Returns an RTCPeerConnection. Setting it allows files to skip the relay, if
    // the peer allows it too. The peer then learns this device's IP address.
    this.createPeerConnection = options.createPeerConnection || null
  }

  _url() {
    return this.rendezvousURL || DefaultRendezvousURL
  }

  _appID() {
    return this.appID || WormholeCLIAppID
  }

  _wordCount() {
    return this.passPhraseComponentLength > 1 ? this.passPhraseComponentLength : 2
  }

  _relayAddr() {
    return this.transitRelayAddress
  }

  _transitURL() {
    if (!this.transitRelayURL) throw new Error('file transfer requires the transitRelayURL client option')
    return this.transitRelayURL
  }
}

// Key derivation functions matching Go implementation
export function derivePhaseKey(key, side, phase) {
  const purpose = concatBytes(
    utf8ToBytes('wormhole:phase:'),
    sha256(toBytes(side)),
    sha256(toBytes(phase))
  )

  return hkdf(key, null, purpose, SECRETBOX_KEY_SIZE)
}

export function deriveTransitKey(key, appID) {
  const purpose = `${appID}/transit-key`
  return hkdf(key, null, purpose, SECRETBOX_KEY_SIZE)
}

export function deriveVerifier(key) {
  const purpose = 'wormhole:verifier'
  return hkdf(key, null, purpose, SECRETBOX_KEY_SIZE)
}

// Message encryption/decryption matching Go implementation
export function openAndUnmarshal(mb, sharedKey) {
  const keySlice = derivePhaseKey(sharedKey, mb.side, mb.phase)
  const nonceAndSealedMsg = hexToBytes(mb.body)

  if (nonceAndSealedMsg.length < NonceSize + SecretboxOverhead) throw errDecryptFailed

  // Split nonce (24 bytes) and sealed message
  const nonce = nonceAndSealedMsg.subarray(0, NonceSize)
  const sealedMsg = nonceAndSealedMsg.subarray(NonceSize)
  const out = secretboxOpen(sealedMsg, nonce, keySlice)
  
  if (!out) {
    throw errDecryptFailed
  }

  return JSON.parse(bytesToUtf8(out))
}

export async function sendEncryptedMessage(rc, msgBytes, sharedKey, sideID, phase) {
  const nonce = randNonce()

  const msgKey = derivePhaseKey(sharedKey, sideID, phase)
  const sealedMsg = secretboxSeal(msgBytes, nonce, msgKey)
  const hexNonceAndSealedMsg = bytesToHex(concatBytes(nonce, sealedMsg))
  return rc.addMessage(phase, hexNonceAndSealedMsg)
}

// Helper functions

// Settles like `promise`, or rejects with the signal's reason once it aborts.
export async function abortable(promise, signal) {
  if (!signal) return promise
  promise.catch(() => {}) // it may still fail after the abort won the race
  let onAbort
  const aborted = new Promise((_, reject) => {
    onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([promise, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

// Tells a connected peer that we gave up, so it does not wait forever.
export async function notifyCancelled(protocol, signal) {
  if (signal?.aborted && protocol?.sharedKey) {
    await protocol.writeAppData({ error: 'transfer cancelled' }).catch(() => {})
  }
}

export function nameplateFromCode(code) {
  const nameplate = code.split('-')[0]
  if (!/^\d+$/.test(nameplate)) {
    throw new Error('non-numeric nameplate')
  }
  return nameplate
}

export function jsonHexMarshal(msg) {
  return bytesToHex(utf8ToBytes(JSON.stringify(msg)))
}

export function jsonHexUnmarshal(hexStr) {
  return JSON.parse(bytesToUtf8(hexToBytes(hexStr)))
}

// Client protocol matching Go clientProtocol
export class ClientProtocol {
  // createPeerConnection comes from the client, if direct connections are allowed.
  constructor(rc, sideID, appID, createPeerConnection = null) {
    this.rc = rc
    this.createPeerConnection = createPeerConnection
    this.peerVersions = {}
    this.sideID = sideID
    this.appID = appID
    this.sharedKey = null
    this.phaseCounter = 0
    this.ch = this._createMessageChannel()
    this.pendingProtocolMessages = []
    this.spake = null
  }

  _createMessageChannel() {
    const msgQueue = []
    const waiters = []
    let closed = false
    const self = this // Capture this for async IIFE
    
    // Start listening for messages from rendezvous client
    ;(async () => {
      try {
        // msgChan() returns an async iterable, not a function to call
        if (!self.rc) {
          throw new Error(`rc is null or undefined`)
        }
        if (typeof self.rc.msgChan !== 'function') {
          throw new Error(`rc.msgChan is not a function. rc type: ${typeof self.rc}, msgChan type: ${typeof self.rc.msgChan}, rc keys: ${Object.keys(self.rc || {}).join(',')}`)
        }
        const msgIter = self.rc.msgChan()
        
        // Start consuming messages immediately - iterator will check queue first
        for await (const msg of msgIter) {
          if (closed) break
          if (msg.type === 'message') {
            if (waiters.length > 0) {
              const waiter = waiters.shift()
              waiter(msg)
            } else {
              msgQueue.push(msg)
            }
          } else if (msg.type === 'error') {
            if (waiters.length > 0) {
              waiters.shift()({ type: 'error', error: msg.error })
            } else {
              msgQueue.push({ type: 'error', error: msg.error })
            }
          } else if (msg.type === 'close') {
            closed = true
            // Wake up all waiters
            while (waiters.length > 0) {
              waiters.shift()({ type: 'close' })
            }
            break
          }
        }
      } catch (err) {
        closed = true
        // Wake up all waiters with error
        while (waiters.length > 0) {
          waiters.shift()({ type: 'error', error: err.message })
        }
      }
    })()

    return {
      async next() {
        if (msgQueue.length > 0) {
          const msg = msgQueue.shift()
          return msg
        }
        return new Promise((resolve) => waiters.push(resolve))
      },
      close() {
        closed = true
      }
    }
  }

  // Magic Wormhole deploys the legacy symmetric python-spake2 profile. It is
  // deliberately different from RFC 9382 SPAKE2 and SPAKE2+.
  async writePake(code) {
    this.spake = magicWormhole(code, this.appID)
    const pakeMsgBody = this.spake.start()
    const pm = {
      pake_v1: bytesToHex(pakeMsgBody)
    }

    return this.rc.addMessage('pake', jsonHexMarshal(pm))
  }

  // Read PAKE message and complete handshake
  async readPake() {
    const gotMsg = await this._nextProtocolMessage(message => message.phase === 'pake')
    
    if (gotMsg.type === 'error') {
      throw new Error(gotMsg.error)
    }
    
    if (gotMsg.phase !== 'pake') {
      throw new Error(`got unexpected phase while waiting for pake: ${gotMsg.phase}`)
    }

    const pake = jsonHexUnmarshal(gotMsg.body)

    if (!pake.pake_v1) {
      throw new Error('PAKE message missing pake_v1 field')
    }

    const otherSidesMsg = hexToBytes(pake.pake_v1)

    if (!this.spake) {
      throw new Error('SPAKE2 not initialized - must call writePake first')
    }

    this.sharedKey = this.spake.finish(otherSidesMsg)

    return this.sharedKey
  }

  verifier() {
    if (!this.sharedKey) {
      throw new Error('shared key not established yet')
    }
    return deriveVerifier(this.sharedKey)
  }

  async writeVersion() {
    const phase = 'version'
    const verInfo = {
      app_versions: this.createPeerConnection ? { 'direct-v1': true } : {}
    }

    const jsonOut = JSON.stringify(verInfo)
    return await sendEncryptedMessage(
      this.rc,
      utf8ToBytes(jsonOut),
      this.sharedKey,
      this.sideID,
      phase
    )
  }

  async readVersion() {
    const gotMsg = await this._nextProtocolMessage(message => message.phase === 'version')
    
    if (gotMsg.type === 'error') {
      throw new Error(gotMsg.error)
    }
    
    if (gotMsg.phase !== 'version') {
      throw new Error(`got unexpected phase while waiting for version: ${gotMsg.phase}`)
    }

    const versions = openAndUnmarshal(gotMsg, this.sharedKey)
    this.peerVersions = versions.app_versions || {}
    return versions
  }

  // How to open a direct connection, or null unless both sides allow it. The
  // collector must still be open, because the peer's addresses arrive through it.
  directOpener(collector, initiator) {
    if (!this.allowsDirect()) return null
    return () => new DirectChannel(
      this.createPeerConnection,
      initiator,
      sdp => this.writeAppData({ direct: { sdp } }),
      () => collector.waitFor('direct')
    )
  }

  allowsDirect() {
    return Boolean(this.createPeerConnection) && this.peerVersions['direct-v1'] === true
  }

  async writeAppData(v) {
    const nextPhase = String(this.phaseCounter)
    this.phaseCounter++

    const jsonOut = JSON.stringify(v)
    return await sendEncryptedMessage(
      this.rc,
      utf8ToBytes(jsonOut),
      this.sharedKey,
      this.sideID,
      nextPhase
    )
  }

  async openAndUnmarshal(phase, v) {
    const gotMsg = await this.ch.next()
    
    if (gotMsg.type === 'error') {
      throw new Error(gotMsg.error)
    }
    
    if (gotMsg.phase !== phase) {
      throw new Error(`got unexpected phase while waiting for ${phase}: ${gotMsg.phase}`)
    }

    return openAndUnmarshal(gotMsg, this.sharedKey)
  }

  async readPlaintext(phase, v) {
    const gotMsg = await this.ch.next()
    
    if (gotMsg.type === 'error') {
      throw new Error(gotMsg.error)
    }
    
    if (gotMsg.phase !== phase) {
      throw new Error(`got unexpected phase while waiting for ${phase}: ${gotMsg.phase}`)
    }

    const result = jsonHexUnmarshal(gotMsg.body)
    Object.assign(v, result)
    return v
  }

  async collect(...msgTypes) {
    return new MessageCollector(
      this.sharedKey,
      () => this._nextProtocolMessage(message => /^\d+$/.test(message.phase)),
      () => this.ch.close(),
      msgTypes
    )
  }

  async _nextProtocolMessage(predicate) {
    const pendingIndex = this.pendingProtocolMessages.findIndex(message =>
      message.type === 'error' || message.type === 'close' || predicate(message)
    )
    if (pendingIndex !== -1) return this.pendingProtocolMessages.splice(pendingIndex, 1)[0]

    while (true) {
      const message = await this.ch.next()
      if (message.type === 'error' || message.type === 'close' || predicate(message)) return message
      this.pendingProtocolMessages.push(message)
    }
  }
}

// Message collector matching Go msgCollector
const COLLECT_TYPE_FIELD = '__collectType'
class MessageCollector {
  constructor(sharedKey, nextMessage, closeChannel, msgTypes) {
    this.sharedKey = sharedKey
    this.nextMessage = nextMessage
    this.closeChannel = closeChannel
    this.collectOffer = msgTypes.includes('offer')
    this.collectTransit = msgTypes.includes('transit')
    this.collectAnswer = msgTypes.includes('answer')
    this.pendingMsgs = new Map()
    this.waiters = new Map()
    this.closed = false
    this.error = null
    
    this._startCollecting()
  }

  async _startCollecting() {
    const errorResult = (e) => {
      this.closeWithErr(e)
      for (const [, waiter] of this.waiters) {
        waiter.reject(e)
      }
      this.waiters.clear()
    }

    // Process messages from channel
    while (!this.closed) {
      try {
        const gotMsg = await this.nextMessage()
        
        if (gotMsg.type === 'close') {
          this.close()
          return
        }
        
        if (gotMsg.type === 'error') {
          errorResult(new Error(gotMsg.error))
          return
        }

        // Phase must be numeric (not "pake" or "version")
        if (!/^\d+$/.test(gotMsg.phase)) {
          // Skip non-numeric phases (they're handled elsewhere)
          continue
        }

        let msg
        try {
          msg = openAndUnmarshal(gotMsg, this.sharedKey)
        } catch (err) {
          errorResult(err)
          return
        }

        let t
        let resultMsg
        
        if (msg.offer) {
          t = 'offer'
          resultMsg = msg.offer
        } else if (msg.transit) {
          t = 'transit'
          resultMsg = msg.transit
        } else if (msg.answer) {
          t = 'answer'
          resultMsg = msg.answer
        } else if (msg.direct) {
          t = 'direct'
          resultMsg = msg.direct
        } else if (msg.error) {
          errorResult(new Error(`TransferError: ${msg.error}`))
          return
        } else {
          continue
        }

        // Check if there's a waiter for this message type
        if (this.waiters.has(t)) {
          const waiter = this.waiters.get(t)
          this.waiters.delete(t)
          waiter.resolve(resultMsg)
        } else {
          if (this.pendingMsgs.has(t)) {
            errorResult(new Error(`got multiple messages of type ${t}`))
            return
          }
          this.pendingMsgs.set(t, resultMsg)
        }
      } catch (err) {
        errorResult(err)
      }
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.closeChannel()
  }

  closeWithErr(err) {
    if (this.closed) return
    this.closed = true
    this.error = err
    this.closeChannel()
  }

  async waitFor(msgTemplateOrType) {
    const { collectType, template, assignResult } = this._prepareCollectRequest(msgTemplateOrType)

    if (this.closed) throw this.error || new Error('message collector closed')

    if (this.pendingMsgs.has(collectType)) {
      const payload = this.pendingMsgs.get(collectType)
      this.pendingMsgs.delete(collectType)
      if (assignResult) {
        Object.assign(template, payload)
        return template
      }
      return payload
    }

    if (this.waiters.has(collectType)) {
      throw new Error('there is already a pending collect request for this type')
    }

    return new Promise((resolve, reject) => {
      this.waiters.set(collectType, {
        resolve: payload => {
          if (assignResult) {
            Object.assign(template, payload)
            resolve(template)
          } else {
            resolve(payload)
          }
        },
        reject
      })

    })
  }

  _prepareCollectRequest(msgTemplateOrType) {
    if (typeof msgTemplateOrType === 'string') {
      this._validateCollectType(msgTemplateOrType)
      return {
        collectType: msgTemplateOrType,
        template: null,
        assignResult: false
      }
    }

    if (!msgTemplateOrType || typeof msgTemplateOrType !== 'object') {
      throw new Error('collector waitFor requires a message type string or a template object')
    }

    const collectType = this._getCollectType(msgTemplateOrType)
    if (collectType === 'unknown') {
      throw new Error('unable to infer message type from template; pass the type string instead')
    }

    return {
      collectType,
      template: msgTemplateOrType,
      assignResult: true
    }
  }

  _validateCollectType(type) {
    if (type !== 'offer' && type !== 'transit' && type !== 'answer' && type !== 'direct') {
      throw new Error(`unknown collect message type ${type}`)
    }
  }

  _getCollectType(msgTemplate) {
    if (!msgTemplate || typeof msgTemplate !== 'object') {
      return 'unknown'
    }

    if (msgTemplate[COLLECT_TYPE_FIELD]) {
      return msgTemplate[COLLECT_TYPE_FIELD]
    }

    if (msgTemplate.message !== undefined || msgTemplate.file !== undefined || msgTemplate.directory !== undefined) {
      return 'offer'
    }
    if (msgTemplate.file_ack !== undefined || msgTemplate.message_ack !== undefined) {
      return 'answer'
    }
    if (msgTemplate['hints-v1'] !== undefined || msgTemplate['abilities-v1'] !== undefined) {
      return 'transit'
    }
    return 'unknown'
  }
}

export const errDecryptFailed = new Error('decrypt message failed')
