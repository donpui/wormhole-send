// Makes QR codes (ISO/IEC 18004) for links: byte mode, error correction level M.

// Per version, from 1: error correction bytes in each block, and number of blocks.
const EC_BYTES = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26]
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16]

export const MAX_LENGTH = 666 // bytes that fit in the largest version above

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => (x * y) % 2 + (x * y) % 3 === 0,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + (x * y) % 3) % 2 === 0
]

// Bytes a version holds in all, data and error correction.
function capacity(version) {
  const size = version * 4 + 17
  const align = version > 1 ? Math.floor(version / 7) + 2 : 0
  const alignment = align ? (align * align - 3) * 25 - (align - 2) * 10 : 0
  // Finders with format areas, timing lines, then version numbers.
  const modules = size * size - 3 * 64 - 31 - 2 * (size - 16) - alignment - (version >= 7 ? 36 : 0)
  return Math.floor(modules / 8)
}

// Multiplication in GF(256), used by the Reed-Solomon error correction.
function multiply(a, b) {
  let product = 0
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d)
    if ((b >>> bit) & 1) product ^= a
  }
  return product
}

function errorCorrection(data, length) {
  const divisor = new Uint8Array(length)
  divisor[length - 1] = 1
  for (let i = 0, root = 1; i < length; i++, root = multiply(root, 2)) {
    for (let j = 0; j < length; j++) divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0)
  }
  const result = new Uint8Array(length)
  for (const byte of data) {
    const factor = byte ^ result[0]
    result.copyWithin(0, 1)
    result[length - 1] = 0
    for (let j = 0; j < length; j++) result[j] ^= multiply(divisor[j], factor)
  }
  return result
}

function codewords(text) {
  const input = new TextEncoder().encode(text)
  let version = 1
  let room
  for (; ; version++) {
    if (version > BLOCKS.length) throw new RangeError('too long for a QR code')
    room = capacity(version) - EC_BYTES[version - 1] * BLOCKS[version - 1]
    if (input.length + (version < 10 ? 2 : 3) <= room) break
  }

  const bits = []
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  push(4, 4) // byte mode
  push(input.length, version < 10 ? 8 : 16)
  for (const byte of input) push(byte, 8)
  push(0, 4)
  const data = new Uint8Array(room)
  bits.forEach((bit, i) => { data[i >>> 3] |= bit << (7 - i % 8) })
  for (let i = bits.length / 8, pad = 0xec; i < room; i++, pad ^= 0xec ^ 0x11) data[i] = pad

  // Split into blocks, the later ones a byte longer, then interleave them.
  const count = BLOCKS[version - 1]
  const short = Math.floor(room / count)
  const longFrom = count - room % count
  const blocks = []
  for (let i = 0, start = 0; i < count; i++) {
    const end = start + short + (i >= longFrom ? 1 : 0)
    blocks.push(data.subarray(start, end))
    start = end
  }
  const checks = blocks.map(block => errorCorrection(block, EC_BYTES[version - 1]))
  const result = []
  for (const parts of [blocks, checks]) {
    for (let i = 0; i <= short || i < EC_BYTES[version - 1]; i++) {
      for (const part of parts) if (i < part.length) result.push(part[i])
    }
  }
  return { version, bytes: result }
}

// Lower is easier to scan: no long runs, solid squares, finder lookalikes or imbalance.
function penalty(rows) {
  const size = rows.length
  let score = 0
  let dark = 0
  const columns = rows.map((_, x) => rows.map(row => row[x]))
  for (const line of [...rows, ...columns]) {
    const text = line.map(Number).join('')
    for (const [run] of text.matchAll(/0{5,}|1{5,}/g)) score += run.length - 2
    score += 40 * [...text.matchAll(/(?=00001011101|10111010000)/g)].length
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (rows[y][x]) dark++
      if (x && y && rows[y][x] === rows[y - 1][x] && rows[y][x] === rows[y][x - 1] && rows[y][x] === rows[y - 1][x - 1]) score += 3
    }
  }
  return score + 10 * Math.floor(Math.abs(dark / (size * size) - 0.5) * 20)
}

// Returns rows of booleans, true for dark, without the light border a code needs.
export function qrCode(text) {
  const { version, bytes } = codewords(text)
  const size = version * 4 + 17
  const rows = Array.from({ length: size }, () => Array(size).fill(false))
  const fixed = Array.from({ length: size }, () => Array(size).fill(false))
  const set = (x, y, dark) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return
    rows[y][x] = Boolean(dark)
    fixed[y][x] = true
  }

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  const square = (cx, cy, radius, light) => {
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) set(cx + x, cy + y, !light.includes(Math.max(Math.abs(x), Math.abs(y))))
    }
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, [2, 4])
  if (version > 1) {
    const count = Math.floor(version / 7) + 2
    const step = Math.ceil((size - 13) / (count * 2 - 2)) * 2
    const at = [6, ...Array.from({ length: count - 1 }, (_, i) => size - 7 - step * (count - 2 - i))]
    for (const x of at) {
      for (const y of at) {
        const onFinder = (x === 6 && y === 6) || (x === 6 && y === size - 7) || (x === size - 7 && y === 6)
        if (!onFinder) square(x, y, 2, [1])
      }
    }
  }
  if (version >= 7) {
    let rest = version
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25)
    const value = version << 12 | rest
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3
      const b = Math.floor(i / 3)
      set(a, b, (value >>> i) & 1)
      set(b, a, (value >>> i) & 1)
    }
  }
  const drawFormat = mask => {
    let rest = mask // level M is 00
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537)
    const value = (mask << 10 | rest) ^ 0x5412
    for (let i = 0; i < 15; i++) {
      const bit = (value >>> i) & 1
      set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, bit)
      set(i < 8 ? size - 1 - i : i === 8 ? 7 : 14 - i, 8, bit)
    }
    set(8, size - 8, true)
  }
  drawFormat(0) // reserves the area

  // The data runs in two-module columns from the right, up and down in turn.
  let bit = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    const upward = ((right + 1) & 2) === 0
    for (let i = 0; i < size; i++) {
      const y = upward ? size - 1 - i : i
      for (const x of [right, right - 1]) {
        if (fixed[y][x]) continue
        rows[y][x] = Boolean((bytes[bit >>> 3] >>> (7 - bit % 8)) & 1)
        bit++
      }
    }
  }

  const flip = mask => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) rows[y][x] = !rows[y][x]
    }
  }
  const scores = MASKS.map((_, mask) => {
    drawFormat(mask)
    flip(mask)
    const score = penalty(rows)
    flip(mask)
    return score
  })
  const best = scores.indexOf(Math.min(...scores))
  drawFormat(best)
  flip(best)
  return rows
}
