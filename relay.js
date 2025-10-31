// relay.js
import { WebSocketServer } from 'ws'

const PORT = 4003
const wss = new WebSocketServer({ port: PORT })
const channels = new Map()

wss.on('connection', (ws) => {
  let code

  ws.on('message', (msg) => {
    try {
      const data = JSON.parse(msg)
      if (data.type === 'join') {
        code = data.code
        if (!channels.has(code)) channels.set(code, [])
        channels.get(code).push(ws)
        console.log(`Client joined code ${code}`)
      } else if (code) {
        const peers = channels.get(code) || []
        for (const peer of peers) {
          if (peer !== ws && peer.readyState === 1) {
            // forward message object as-is (preserve type/payload)
            peer.send(JSON.stringify(data))
          }
        }
      }
    } catch (e) {
      console.error('Bad message from client:', e)
    }
  })

  ws.on('close', () => {
    if (code) {
      channels.set(code, (channels.get(code) || []).filter((p) => p !== ws))
    }
  })
})

console.log(`Relay server running on ws://localhost:${PORT}`)


