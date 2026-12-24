// Keeps the screen on during a transfer: a phone that locks itself suspends the
// page and drops its connections. Does nothing where browsers don't support it.
let wanted = false
let pending = false
let lock = null

async function acquire() {
  if (!wanted || pending || (lock && !lock.released) || document.visibilityState !== 'visible') return
  pending = true
  try {
    lock = await navigator.wakeLock.request('screen')
  } catch {
    // Unsupported, low battery, or no tap yet: the next tap tries again.
  }
  pending = false
  if (!wanted) release()
}

function release() {
  lock?.release().catch(() => {})
  lock = null
}

export function keepAwake(on) {
  wanted = on
  // Browsers release the lock whenever the page is hidden, and Safari may refuse
  // one that doesn't follow a tap, as when a shared link starts by itself.
  const listen = on ? 'addEventListener' : 'removeEventListener'
  document[listen]('visibilitychange', acquire)
  document[listen]('click', acquire, true)
  if (on) acquire()
  else release()
}
