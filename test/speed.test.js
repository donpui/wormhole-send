import assert from 'node:assert/strict'
import test from 'node:test'
import { speedometer } from '../web/speed.js'

test('speed covers the last seconds and falls to zero when nothing moves', () => {
  const speed = speedometer()
  assert.equal(speed.add(0, 0), null)
  assert.equal(speed.add(500, 500), null)
  assert.equal(speed.add(1000, 1000), 1000)

  let bytes = 1000
  let time = 1000
  const run = perSecond => {
    let latest
    for (let i = 0; i < 12; i++) latest = speed.add(bytes += perSecond / 2, time += 500)
    return latest
  }
  assert.equal(run(4000), 4000) // the slower start no longer counts
  assert.equal(run(0), 0)
})
