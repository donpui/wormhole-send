import { randHex } from './crypto.js'

const DEFAULT_TIMEOUT = 30_000

function messageID() {
  return randHex(8)
}

function responseID(message) {
  return message.id || message.orig?.id
}

export class RendezvousClient {
  constructor(url, sideID, appID, options = {}) {
    this.url = url
    this.sideID = sideID
    this.appID = appID
    this.timeout = options.timeout || DEFAULT_TIMEOUT
    this.debug = options.debug ?? globalThis.process?.env?.WORMHOLE_DEBUG === '1'
    this.ws = null
    this.mailboxID = null
    this.nameplate = null
    this.closed = false

    this.controlQueue = []
    this.controlWaiters = []
    this.mailboxQueue = []
    this.mailboxWaiters = []
    this.seenMailboxMessages = new Set()
    this.releasingNameplate = false
  }

  async connect() {
    if (this.ws) throw new Error('rendezvous client is already connected')

    // Native WebSocket: available in browsers and in Node 22+.
    this.ws = new WebSocket(this.url)
    this.ws.addEventListener('message', ({ data }) => {
      try {
        this._deliver(JSON.parse(data))
      } catch (error) {
        this._fail(new Error(`invalid mailbox message: ${error.message}`))
      }
    })
    this.ws.addEventListener('error', event => this._fail(this._connectionError(event)))
    this.ws.addEventListener('close', () => {
      if (!this.closed) this._fail(new Error('rendezvous connection closed'))
    })

    const welcomePromise = this._waitForControl(
      message => message.type === 'welcome',
      'welcome'
    )

    const openPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`connection timeout to ${this.url}`)), this.timeout)
      this.ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolve()
      }, { once: true })
      this.ws.addEventListener('error', event => {
        clearTimeout(timer)
        reject(this._connectionError(event))
      }, { once: true })
    })

    const [, welcome] = await Promise.all([openPromise, welcomePromise])
    if (welcome.welcome?.error) throw new Error(`mailbox server error: ${welcome.welcome.error}`)

    await this._command({
      type: 'bind',
      appid: this.appID,
      side: this.sideID,
      client_version: ['wormhole-pass', '0.1.0']
    })

    return welcome.welcome || {}
  }

  async createMailbox() {
    const response = await this._command({ type: 'allocate' }, 'allocated')
    return String(response.nameplate)
  }

  async attachMailbox(nameplate) {
    const normalized = String(nameplate)
    const response = await this._command({ type: 'claim', nameplate: normalized }, 'claimed')
    this.nameplate = normalized
    return response.mailbox
  }

  async openMailbox(mailbox) {
    this.mailboxID = mailbox
    await this._command({ type: 'open', mailbox })
  }

  async addMessage(phase, body) {
    await this._command({ type: 'add', phase: String(phase), body })
  }

  async releaseNameplate() {
    if (!this.nameplate || this.releasingNameplate || this.closed) return

    const nameplate = this.nameplate
    this.releasingNameplate = true
    try {
      await this._command({ type: 'release', nameplate }, 'released')
      if (this.nameplate === nameplate) this.nameplate = null
    } finally {
      this.releasingNameplate = false
    }
  }

  msgChan() {
    const self = this
    return {
      async *[Symbol.asyncIterator]() {
        while (!self.closed) {
          const message = await self._nextMailboxMessage()
          if (message.type === 'close') return
          if (message.type === 'error') throw message.error
          yield message
        }
      }
    }
  }

  async close(mood = 'happy') {
    if (this.closed) return

    try {
      if (this.nameplate) await this.releaseNameplate()
      if (this.mailboxID && this.ws?.readyState === WebSocket.OPEN) {
        await this._command({ type: 'close', mailbox: this.mailboxID, mood }, 'closed')
      }
    } finally {
      this.closed = true
      this._wakeMailboxWaiters({ type: 'close' })
      if (this.ws) this.ws.close()
    }
  }

  _deliver(message) {
    if (this.debug) console.error(`[mailbox] <- ${JSON.stringify(message)}`)
    if (message.type === 'message') {
      if (message.side === this.sideID) return

      const duplicateKey = message.id
        ? `${message.side}:${message.id}`
        : `${message.side}:${message.phase}:${message.body}`
      if (this.seenMailboxMessages.has(duplicateKey)) return
      this.seenMailboxMessages.add(duplicateKey)

      if (this.nameplate && !this.releasingNameplate) {
        void this.releaseNameplate().catch(() => {})
      }

      if (this.mailboxWaiters.length) this.mailboxWaiters.shift()(message)
      else this.mailboxQueue.push(message)
      return
    }

    const waiterIndex = this.controlWaiters.findIndex(waiter => waiter.predicate(message))
    if (waiterIndex !== -1) {
      const [waiter] = this.controlWaiters.splice(waiterIndex, 1)
      clearTimeout(waiter.timer)
      waiter.resolve(message)
    } else {
      this.controlQueue.push(message)
    }
  }

  async _command(command, responseType = null) {
    const id = messageID()
    const outgoing = { ...command, id }
    const matches = message => responseID(message) === id
    const ackPromise = this._waitForControl(
      message => matches(message) && (message.type === 'ack' || message.type === 'error'),
      `ack for ${command.type}`
    )
    const responsePromise = responseType
      ? this._waitForControl(
          // Some deployed v1 servers omit the command id on direct responses
          // such as "claimed", even though their ack still carries it.
          message => message.type === responseType || (matches(message) && message.type === 'error'),
          `${responseType} response`
        )
      : null

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('rendezvous connection is not open')
    }
    if (this.debug) console.error(`[mailbox] -> ${JSON.stringify(outgoing)}`)
    this.ws.send(JSON.stringify(outgoing))

    const ack = await ackPromise
    this._throwIfServerError(ack)
    if (!responsePromise) return ack

    const response = await responsePromise
    this._throwIfServerError(response)
    return response
  }

  _waitForControl(predicate, description) {
    const queuedIndex = this.controlQueue.findIndex(predicate)
    if (queuedIndex !== -1) {
      return Promise.resolve(this.controlQueue.splice(queuedIndex, 1)[0])
    }

    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve, reject, timer: null }
      waiter.timer = setTimeout(() => {
        const index = this.controlWaiters.indexOf(waiter)
        if (index !== -1) this.controlWaiters.splice(index, 1)
        reject(new Error(`timeout waiting for ${description}`))
      }, this.timeout)
      this.controlWaiters.push(waiter)
    })
  }

  _nextMailboxMessage() {
    if (this.mailboxQueue.length) return Promise.resolve(this.mailboxQueue.shift())
    if (this.closed) return Promise.resolve({ type: 'close' })
    return new Promise(resolve => this.mailboxWaiters.push(resolve))
  }

  _throwIfServerError(message) {
    if (message.type === 'error') {
      throw new Error(`mailbox server error: ${message.error || 'unknown error'}`)
    }
  }

  // Browsers hide the reason for a failed connection; Node may provide one.
  _connectionError(event) {
    const detail = event.message || event.error?.message
    return new Error(`mailbox connection to ${this.url} failed${detail ? `: ${detail}` : ''}`)
  }

  _fail(error) {
    if (this.closed) return
    this.closed = true
    for (const waiter of this.controlWaiters.splice(0)) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
    this._wakeMailboxWaiters({ type: 'error', error })
  }

  _wakeMailboxWaiters(message) {
    for (const resolve of this.mailboxWaiters.splice(0)) resolve(message)
  }
}
