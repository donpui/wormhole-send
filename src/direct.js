// A WebRTC data channel between two browsers, with the same events and methods
// as a WebSocket so that transit can run over either. Transit still encrypts and
// authenticates everything inside it; WebRTC's own encryption is not relied on.
const GATHER_TIMEOUT = 2_000
const CLOSE_TIMEOUT = 2_000
// Enough to keep the channel busy without piling the file up in memory.
const HIGH_WATER_MARK = 256 * 1024
const MAX_SDP_LENGTH = 64 * 1024

export class DirectChannel extends EventTarget {
  // `send(sdp)` and `receive()` pass descriptions through the encrypted mailbox.
  constructor(createPeerConnection, initiator, send, receive) {
    super()
    this.pc = createPeerConnection()
    this.done = false
    // Both sides declare the channel, so it needs no announcement.
    this.channel = this.pc.createDataChannel('transit', { negotiated: true, id: 0 })
    this.channel.binaryType = 'arraybuffer'
    this.channel.bufferedAmountLowThreshold = HIGH_WATER_MARK / 2
    this.channel.addEventListener('open', () => this.dispatchEvent(new Event('open')))
    this.channel.addEventListener('message', ({ data }) => this.dispatchEvent(new MessageEvent('message', { data })))
    this.channel.addEventListener('close', () => this._finish())
    this.pc.addEventListener('connectionstatechange', () => {
      if (this.pc.connectionState === 'failed') this._finish()
    })
    this._negotiate(initiator, send, receive).catch(() => this._finish())
  }

  async _negotiate(initiator, send, receive) {
    const readRemote = async type => {
      const { sdp } = await receive()
      if (typeof sdp !== 'string' || sdp.length > MAX_SDP_LENGTH) throw new Error('invalid direct connection message')
      await this.pc.setRemoteDescription({ type, sdp })
    }
    if (!initiator) await readRemote('offer')
    await this.pc.setLocalDescription(initiator ? await this.pc.createOffer() : await this.pc.createAnswer())
    await this._gathered()
    if (this.done) return
    await send(this.pc.localDescription.sdp)
    if (initiator) await readRemote('answer')
  }

  // Addresses go out in one message, without the ones that take too long to find.
  async _gathered() {
    if (this.pc.iceGatheringState === 'complete') return
    let timer
    await new Promise(resolve => {
      timer = setTimeout(resolve, GATHER_TIMEOUT)
      this.pc.addEventListener('icegatheringstatechange', () => {
        if (this.pc.iceGatheringState === 'complete') resolve()
      })
    })
    clearTimeout(timer)
  }

  get bufferedAmount() {
    return this.channel.bufferedAmount
  }

  // Resolves once there is room for more. Browsers slow timers down in tabs that
  // are out of view, but not this event.
  async drain() {
    if (this.done || this.bufferedAmount <= HIGH_WATER_MARK) return
    await new Promise(resolve => {
      this.channel.addEventListener('bufferedamountlow', resolve, { once: true })
      this.addEventListener('close', resolve, { once: true })
    })
  }

  send(bytes) {
    this.channel.send(bytes)
  }

  // Lets the channel deliver what it holds before the connection goes away.
  close() {
    if (this.done || this.timer) return
    if (this.channel.readyState !== 'open') return this._finish()
    this.timer = setTimeout(() => this._finish(), CLOSE_TIMEOUT)
    this.channel.close()
  }

  // Closing a peer connection fires no events of its own.
  _finish() {
    if (this.done) return
    this.done = true
    clearTimeout(this.timer)
    this.pc.close()
    this.dispatchEvent(new Event('close'))
  }
}
