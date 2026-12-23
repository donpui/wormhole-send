// Minimal in-process mailbox and transit relay, enough to connect two clients.
import { once } from 'node:events'
import { WebSocketServer } from 'ws'

async function listen(onConnection) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  server.on('connection', onConnection)
  await once(server, 'listening')
  return {
    url: `ws://127.0.0.1:${server.address().port}`,
    close() {
      for (const socket of server.clients) socket.terminate()
      server.close()
    }
  }
}

export function startMailbox() {
  const mailboxes = new Map()
  return listen(socket => {
    const send = message => socket.send(JSON.stringify(message))
    let side
    let mailbox
    send({ type: 'welcome', welcome: {} })
    socket.on('message', data => {
      const command = JSON.parse(data)
      send({ type: 'ack', id: command.id })
      if (command.type === 'bind') side = command.side
      if (command.type === 'allocate') send({ type: 'allocated', nameplate: '1' })
      if (command.type === 'claim') send({ type: 'claimed', mailbox: `mailbox-${command.nameplate}` })
      if (command.type === 'release') send({ type: 'released' })
      if (command.type === 'close') send({ type: 'closed' })
      if (command.type === 'open') {
        if (!mailboxes.has(command.mailbox)) mailboxes.set(command.mailbox, { messages: [], listeners: [] })
        mailbox = mailboxes.get(command.mailbox)
        mailbox.listeners.push(send)
        mailbox.messages.forEach(send)
      }
      if (command.type === 'add') {
        const message = { type: 'message', side, phase: command.phase, body: command.body, id: command.id }
        mailbox.messages.push(message)
        mailbox.listeners.forEach(deliver => deliver(message))
      }
    })
  })
}

// `tamper(bytes, index)` may alter a forwarded message or return null to hang up.
export function startRelay(tamper = bytes => bytes) {
  const waiting = new Map()
  let forwarded = 0
  return listen(socket => {
    let peer
    socket.on('message', data => {
      if (peer) {
        const bytes = tamper(data, forwarded++)
        if (bytes) peer.send(bytes)
        else { peer.close(); socket.close() }
        return
      }
      const token = data.toString().split(' ')[2]
      if (!waiting.has(token)) {
        waiting.set(token, other => { peer = other })
        waiting.get(token).socket = socket
        return
      }
      const setPeer = waiting.get(token)
      waiting.delete(token)
      peer = setPeer.socket
      setPeer(socket)
      peer.send(Buffer.from('ok\n'))
      socket.send(Buffer.from('ok\n'))
    })
    socket.on('close', () => peer?.close())
  })
}
