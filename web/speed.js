// Transfer speed over the last few seconds, so it follows changes without jumping
// about. Call add() at a steady pace, also when nothing moves.
const WINDOW = 5000
const SHORTEST = 1000

export function speedometer() {
  const samples = []
  return {
    // Returns bytes per second, or null while it is too early to tell.
    add(bytes, time) {
      samples.push({ bytes, time })
      while (samples.length > 2 && time - samples[1].time >= WINDOW) samples.shift()
      const [first] = samples
      const elapsed = time - first.time
      return elapsed < SHORTEST ? null : Math.max(0, bytes - first.bytes) * 1000 / elapsed
    }
  }
}
