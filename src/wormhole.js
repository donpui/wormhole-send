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
const MAX_PENDING_PHASES = 16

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
    this.verifierOk = options.verifierOk ?? null
    if (this.verifierOk !== null && typeof this.verifierOk !== 'function') {
      throw new TypeError('verifierOk must be a function')
    }
    this.handshakeTimeout = options.handshakeTimeout ?? 300_000
    if (!Number.isInteger(this.handshakeTimeout) || this.handshakeTimeout < 1 || this.handshakeTimeout > 0x7fffffff) {
      throw new RangeError('invalid handshake timeout in milliseconds')
    }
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
  if (typeof code !== 'string' || !/^\d{1,40}(-[\p{L}\p{N}]+)+$/u.test(code)) {
    throw new Error('invalid wormhole code: expected a numeric nameplate and secret words')
  }
  return code.split('-', 1)[0]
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
    this.messages = rc.msgChan()[Symbol.asyncIterator]()
    this.pendingProtocolMessages = new Map()
    this.nextIncomingPhase = 0
    this.spake = null
  }

  async handshake(code, client, role, signal) {
    // Aborts for the caller's signal or the deadline. AbortSignal.any would do
    // the same, but Safari before 17.4 and Chrome before 116 don't have it.
    const either = new AbortController()
    const stop = either.signal
    const onAbort = () => either.abort(signal.reason)
    if (signal?.aborted) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
    let timer
    try {
      stop.throwIfAborted()
      await this.writePake(code)
      // The other person may take any time to enter the code, so the deadline
      // starts only once their first handshake message has arrived.
      await this.readPake()
      timer = setTimeout(() => {
        const error = new Error('timeout waiting for the peer to complete the handshake')
        either.abort(error)
        this.rc.abort(error)
      }, client.handshakeTimeout)
      await this.writeVersion()
      await this.readVersion()
      stop.throwIfAborted()
      if (client.verifierOk) {
        const message = `${role} rejected verification check, abandoned transfer`
        try {
          const decision = client.verifierOk(bytesToHex(this.verifier()))
          if (await abortable(Promise.resolve(decision), stop) !== true) throw new Error(message)
        } catch (error) {
          if (!stop.aborted) await this.writeAppData({ error: message }).catch(() => {})
          throw error
        }
      }
      stop.throwIfAborted()
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      this.discardPake()
    }
  }

  discardPake() {
    const state = this.spake
    this.spake = null
    if (!state) return
    if (state.destroy) return state.destroy()
    // Compatibility with pinned web-spake2-js 61a8faf. Its password bytes
    // are owned by the instance because we always pass a string.
    state.password.fill(0)
    state.w = state.x = state.outboundMessage = undefined
    state.finished = true
  }

  // Magic Wormhole deploys the legacy symmetric python-spake2 profile. It is
  // deliberately different from RFC 9382 SPAKE2 and SPAKE2+.
  async writePake(code) {
    nameplateFromCode(code)
    this.spake = magicWormhole(code, this.appID)
    const pakeMsgBody = this.spake.start()
    const pm = {
      pake_v1: bytesToHex(pakeMsgBody)
    }

    return this.rc.addMessage('pake', jsonHexMarshal(pm))
  }

  // Read PAKE message and complete handshake
  async readPake() {
    if (!this.spake) throw new Error('SPAKE2 not initialized - must call writePake first')
    try {
      const gotMsg = await this._nextProtocolMessage('pake')
      if (gotMsg.body.length > 4096) throw new Error('PAKE message too large')
      const pake = jsonHexUnmarshal(gotMsg.body)
      if (typeof pake?.pake_v1 !== 'string' || pake.pake_v1.length !== 66) {
        throw new Error('invalid PAKE message')
      }
      this.sharedKey = this.spake.finish(hexToBytes(pake.pake_v1))
      return this.sharedKey
    } finally {
      this.discardPake()
    }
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
    const gotMsg = await this._nextProtocolMessage('version')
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

  async collect(...msgTypes) {
    return new MessageCollector(
      this.sharedKey,
      () => this._nextProtocolMessage(String(this.nextIncomingPhase++)),
      () => this.pendingProtocolMessages.clear(),
      msgTypes
    )
  }

  // Pull directly from the bounded mailbox. A relay may reorder or repeat
  // messages. Deliver numeric phases once in sequence, starting at zero.
  async _nextProtocolMessage(phase) {
    if (this.pendingProtocolMessages.has(phase)) {
      const message = this.pendingProtocolMessages.get(phase)
      this.pendingProtocolMessages.delete(phase)
      return message
    }
    while (true) {
      const { value: message, done } = await this.messages.next()
      if (done || message.type === 'close') throw new Error('mailbox connection closed')
      if (message.type === 'error') throw new Error(message.error)
      if (message.phase === phase) return message
      const earlyVersion = message.phase === 'version' && phase === 'pake'
      const futureData = /^(0|[1-9]\d*)$/.test(message.phase) && Number(message.phase) >= this.nextIncomingPhase
      if (!earlyVersion && !futureData) continue
      if (this.pendingProtocolMessages.has(message.phase)) continue
      if (this.pendingProtocolMessages.size >= MAX_PENDING_PHASES) throw new Error('pending phase limit exceeded')
      this.pendingProtocolMessages.set(message.phase, message)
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
