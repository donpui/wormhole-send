// Minimal Magic Wormhole mailbox v1 client for rendezvous
import WebSocket from 'ws'

export async function connectMailbox ({ url, appId, code, side }) {
  const ws = new WebSocket(url)
  const pending = []
  const waiters = []
  let isOpen = false

  const take = () => {
    if (pending.length) return Promise.resolve(pending.shift())
    return new Promise((resolve) => waiters.push(resolve))
  }

  ws.on('open', () => {
    isOpen = true
    const bindMsg = { type: 'bind', appid: appId, side }
    // debug
    console.log('[mailbox] ->', bindMsg)
    ws.send(JSON.stringify(bindMsg))
    if (!code) {
      const alloc = { type: 'allocate' }
      console.log('[mailbox] ->', alloc)
      ws.send(JSON.stringify(alloc))
    } else {
      const nameplate = String(code).split('-')[0]
      const claim = { type: 'claim', nameplate }
      console.log('[mailbox] ->', claim)
      ws.send(JSON.stringify(claim))
      // wait for 'claimed' to get mailbox, then send open
    }
  })

  ws.on('message', (data) => {
    let msg
    try { msg = JSON.parse(data) } catch {}
    if (!msg) return
    console.log('[mailbox] <-', msg)
    if (waiters.length) waiters.shift()(msg)
    else pending.push(msg)
  })

  ws.on('error', (e) => {
    // surface as a special message for the consumer
    const msg = { type: 'error', error: e.message }
    if (waiters.length) waiters.shift()(msg)
    else pending.push(msg)
  })

  // helper to send a mailbox message (phase-labeled)
  function sendPhase (phase, payloadB64) {
    // Per v1 client protocol, outbound is 'add', inbound is 'message'
    const out = { type: 'add', phase, body: payloadB64 }
    console.log('[mailbox] ->', out)
    ws.send(JSON.stringify(out))
  }

  // drive initial handshake with mailbox
  async function init () {
    // expect: bound, (allocated?) claimed(mailbox), opened
    let allocatedNameplate = code ? String(code).split('-')[0] : undefined
    let mailbox
    let openedSent = false
    while (true) {
      const m = await take()
      if (m.type === 'allocated') {
        allocatedNameplate = String(m.nameplate || m.code || m.number || m.name || m.value)
        const claim = { type: 'claim', nameplate: allocatedNameplate }
        console.log('[mailbox] ->', claim)
        ws.send(JSON.stringify(claim))
      } else if (m.type === 'claimed') {
        mailbox = m.mailbox
        const open = { type: 'open', mailbox, side }
        console.log('[mailbox] ->', open)
        ws.send(JSON.stringify(open))
        // ask server to deliver any queued messages
        const list = { type: 'list', mailbox }
        console.log('[mailbox] ->', list)
        ws.send(JSON.stringify(list))
        openedSent = true
      } else if (m.type === 'opened') {
        const fullCode = allocatedNameplate
        return { code: fullCode, sendPhase, next: take }
      } else if (m.type === 'ack' && openedSent) {
        // some servers ack open/list without explicit 'opened'
        const fullCode = allocatedNameplate
        return { code: fullCode, sendPhase, next: take }
      } else if (m.type === 'error') {
        throw new Error(m.error)
      }
    }
  }

  // wait until socket is open then proceed
  await new Promise((res) => ws.once('open', res))
  return await init()
}

export async function receivePhase ({ next, mySide, phase }) {
  while (true) {
    const m = await next()
    if (m.type !== 'message') continue
    if (m.side && mySide && m.side === mySide) continue // ignore our own echoes
    if (typeof m.phase !== 'string' || typeof m.body !== 'string') continue
    if (phase && m.phase !== phase) continue
    return m
  }
}


