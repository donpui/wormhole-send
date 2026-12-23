// Minimal in-process mailbox and transit relay, enough to connect two clients.

// `onConnection(socket)` returns the handlers for that connection.
function listen(onConnection) {
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: (request, server) => server.upgrade(request, { data: {} }) ? undefined : new Response(null, { status: 400 }),
    websocket: {
      open(socket) { socket.data = onConnection(socket) },
      message(socket, data) { socket.data.message(data) },
      close(socket) { socket.data.close?.() }
    }
  })
  return { url: `ws://127.0.0.1:${server.port}`, close: () => server.stop(true) }
}

export function startMailbox() {
  const mailboxes = new Map()
  return listen(socket => {
    const send = message => socket.send(JSON.stringify(message))
    let side
    let mailbox
    send({ type: 'welcome', welcome: {} })
    return { message(data) {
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
    } }
  })
}

// `tamper(bytes, index)` may alter a forwarded message or return null to hang up.
export function startRelay(tamper = bytes => bytes) {
  const waiting = new Map()
  let forwarded = 0
  return listen(socket => {
    let peer
    const message = data => {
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
    }
    return { message, close: () => peer?.close() }
  })
}
