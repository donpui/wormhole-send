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
  // Browsers release the lock whenever the page is hidden. On iPhones, in every
  // browser, the first request must come within seconds of a tap, which fails when
  // a shared link starts by itself. Any later tap will do; iPhones send no click
  // for taps outside buttons, hence touchend.
  const listen = on ? 'addEventListener' : 'removeEventListener'
  document[listen]('visibilitychange', acquire)
  document[listen]('click', acquire, true)
  document[listen]('touchend', acquire, true)
  if (on) acquire()
  else release()
}
