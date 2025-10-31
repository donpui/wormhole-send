// client.js
import WebSocket from 'ws'
import spake2Pkg from 'web-spake2-js'
import crypto from 'crypto'
import { connectMailbox, receivePhase } from './mailbox.js'

// Using spake2-js CommonJS exports via ESM default import

const relay = process.env.RELAY_URL || 'ws://localhost:4002'
const mailboxUrl = process.env.MAILBOX_URL || 'ws://localhost:4000/v1'
const appId = process.env.MAILBOX_APPID || 'wormhole.pass'
const useMailbox = process.env.USE_MAILBOX || true
const code = process.argv[2] || 'test123'
const roleRaw = process.argv[3] || 'A' // accepts variants like A/AA/a
const role = roleRaw[0].toUpperCase() // normalize to 'A' or 'B'
const clientIdentity = 'A'
const serverIdentity = 'B'
const salt = 'wormhole-salt'

function deriveKey (secret) {
  return crypto.createHash('sha256').update(secret).digest().slice(0, 32)
}

function encrypt (sharedKey, plaintext) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', sharedKey, iv)
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64')
}

function decrypt (sharedKey, dataB64) {
  const data = Buffer.from(dataB64, 'base64')
  const iv = data.slice(0, 12)
  const tag = data.slice(12, 28)
  const ciphertext = data.slice(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', sharedKey, iv)
  decipher.setAuthTag(tag)
  return decipher.update(ciphertext, undefined, 'utf8') + decipher.final('utf8')
}

async function runViaMailbox () {
  const side = crypto.randomBytes(8).toString('hex')
  console.log(`[${role}] connecting to mailbox ${mailboxUrl} appId=${appId} code=${code} side=${side}`)
  const { spake2, spake2Plus, ClientSharedSecret } = spake2Pkg
  const suite = spake2({ mhf: { n: 16384, r: 8, p: 1 }, kdf: { AAD: '' } })

  let state
  if (role === 'A') {
    state = await suite.startClient(clientIdentity, serverIdentity, code, salt)
  } else {
    const verifier = await suite.computeVerifier(code, salt, clientIdentity, serverIdentity)
    state = await suite.startServer(clientIdentity, serverIdentity, verifier)
  }

  const firstMsg = state.getMessage()
  const firstMsgB64 = Buffer.from(firstMsg).toString('base64')

  const conn = await connectMailbox({ url: mailboxUrl, appId, code, side })
  console.log(`[${role}] mailbox opened, code=${code}`)

  if (role === 'A') {
    // A sends SPAKE first
    conn.sendPhase('spake', firstMsgB64)
    const m = await receivePhase({ next: conn.next, mySide: side, phase: 'spake' })
    if (m.phase !== 'spake') return console.error(`[${role}] unexpected phase`, m.phase)
    const peerMsg = Buffer.from(m.body, 'base64')
    const shared = state.finish(peerMsg)
    const sharedKey = deriveKey(shared.toBuffer())
    console.log(`[${role}] ✅ Shared key derived: ${sharedKey.toString('hex')}`)
    const encrypted = encrypt(sharedKey, 'Hello from A!')
    conn.sendPhase('app', encrypted)
  } else {
    // B waits for SPAKE, then replies with SPAKE
    const m = await receivePhase({ next: conn.next, mySide: side, phase: 'spake' })
    if (m.phase !== 'spake') return console.error(`[${role}] unexpected phase`, m.phase)
    const peerMsg = Buffer.from(m.body, 'base64')
    conn.sendPhase('spake', firstMsgB64)
    const shared = state.finish(peerMsg)
    const sharedKey = deriveKey(shared.toBuffer())
    console.log(`[${role}] ✅ Shared key derived: ${sharedKey.toString('hex')}`)
    const appMsg = await receivePhase({ next: conn.next, mySide: side, phase: 'app' })
    if (appMsg.phase === 'app') {
      const decrypted = decrypt(sharedKey, appMsg.body)
      console.log(`[${role}] 📩 Received:`, decrypted)
    }
  }
}

async function runViaSimpleRelay () {
  const ws = new WebSocket(relay)
  console.log(`[${role}] connecting to ${relay} with code=${code}`)

  ws.on('open', async () => {
    console.log(`[${role}] connected, joining channel...`)
    ws.send(JSON.stringify({ type: 'join', code }))

    const password = code
    const suite = spake2Pkg.spake2({
      mhf: { n: 16384, r: 8, p: 1 },
      kdf: { AAD: '' }
    })

    let state
    if (role === 'A') {
      state = await suite.startClient(clientIdentity, serverIdentity, password, salt)
    } else {
      const verifier = await suite.computeVerifier(password, salt, clientIdentity, serverIdentity)
      state = await suite.startServer(clientIdentity, serverIdentity, verifier)
    }

    const firstMsg = state.getMessage()
    const firstMsgB64 = Buffer.from(firstMsg).toString('base64')
    console.log(`[${role}] sending SPAKE2 first message (${firstMsg.length} bytes)`)
    ws.send(JSON.stringify({ type: 'spake', payload: firstMsgB64 }))

    let handshakeDone = false
    let sharedKey
    const pendingAppMessages = []
    const resendIntervalMs = 500
    const maxResendMs = 10000
    const startedAt = Date.now()
    const spakeResender = setInterval(() => {
      if (handshakeDone) return clearInterval(spakeResender)
      if (Date.now() - startedAt > maxResendMs) return clearInterval(spakeResender)
      console.log(`[${role}] resending SPAKE hello`)
      ws.send(JSON.stringify({ type: 'spake', payload: firstMsgB64 }))
    }, resendIntervalMs)

    ws.on('message', async (m) => {
      const msg = JSON.parse(m)
      if (msg.type === 'spake') {
        ws.send(JSON.stringify({ type: 'spake', payload: firstMsgB64 }))
        if (handshakeDone) return
        const peerMsg = Buffer.from(msg.payload, 'base64')
        console.log(`[${role}] received peer SPAKE message (${peerMsg.length} bytes), finishing handshake`)
        const shared = state.finish(peerMsg)
        sharedKey = deriveKey(shared.toBuffer())
        handshakeDone = true
        clearInterval(spakeResender)
        console.log(`[${role}] ✅ Shared key derived: ${sharedKey.toString('hex')}`)
        if (role === 'A') {
          const encrypted = encrypt(sharedKey, 'Hello from A!')
          console.log(`[${role}] sending encrypted app message`)
          ws.send(JSON.stringify({ type: 'app', payload: encrypted }))
        }
        while (pendingAppMessages.length) {
          const early = pendingAppMessages.shift()
          const decrypted = decrypt(sharedKey, early.payload)
          console.log(`[${role}] 📩 Received (buffered):`, decrypted)
        }
      } else if (msg.type === 'app') {
        if (!handshakeDone) {
          console.log(`[${role}] app message received before handshake complete; buffering`)
          pendingAppMessages.push(msg)
        } else {
          const decrypted = decrypt(sharedKey, msg.payload)
          console.log(`[${role}] 📩 Received:`, decrypted)
        }
      }
    })
  })

  ws.on('error', (err) => {
    console.error(`[${role}] WebSocket error:`, err.message)
  })

  ws.on('close', (code, reason) => {
    console.log(`[${role}] connection closed`, code, reason?.toString?.())
  })
}

;(async () => {
  try {
    if (useMailbox) {
      await runViaMailbox()
    } else {
      await runViaSimpleRelay()
    }
  } catch (e) {
    console.error(`[${role}] fatal:`, e.message)
  }
})()
