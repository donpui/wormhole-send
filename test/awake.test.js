import assert from 'node:assert/strict'
import test from 'node:test'
import { keepAwake } from '../web/awake.js'

const tick = () => new Promise(resolve => setTimeout(resolve))

test('the screen stays on during a transfer and only then', async () => {
  const saved = ['document', 'navigator'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  const define = (key, value) => Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const locks = []
  let refuse = false
  const held = () => locks.filter(lock => !lock.released).length
  define('document', page)
  define('navigator', {
    wakeLock: {
      async request() {
        await tick()
        if (refuse) throw new Error('NotAllowedError')
        const lock = { released: false, async release() { this.released = true } }
        locks.push(lock)
        return lock
      }
    }
  })
  const settle = async () => { await tick(); await tick() }

  try {
    keepAwake(true)
    page.dispatchEvent(new Event('click')) // must not ask twice
    await settle()
    assert.equal(locks.length, 1)

    // The browser releases the lock while the page is hidden.
    locks[0].released = true
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.equal(held(), 0)
    page.visibilityState = 'visible'
    page.dispatchEvent(new Event('visibilitychange'))
    await settle()
    assert.equal(held(), 1)

    keepAwake(false)
    page.dispatchEvent(new Event('click'))
    await settle()
    assert.equal(held(), 0)

    // Refused at first, granted after a tap.
    refuse = true
    keepAwake(true)
    await settle()
    assert.equal(held(), 0)
    refuse = false
    page.dispatchEvent(new Event('touchend'))
    await settle()
    assert.equal(held(), 1)
    keepAwake(false)

    // Cancelled before the browser answered.
    keepAwake(true)
    keepAwake(false)
    await settle()
    assert.equal(held(), 0)

    // Unsupported browsers carry on without it.
    define('navigator', {})
    keepAwake(true)
    await settle()
    keepAwake(false)
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
})
