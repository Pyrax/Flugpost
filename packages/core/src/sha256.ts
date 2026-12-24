const roots = (count: number, power: number) => {
  const values: number[] = []
  for (let n = 2; values.length < count; n++) {
    let isPrime = true
    for (let i = 2; i * i <= n; i++) if (n % i === 0) isPrime = false
    // The first 32 bits behind the point.
    if (isPrime) values.push(((n ** power % 1) * 2 ** 32) | 0)
  }
  return values
}
const constants = roots(64, 1 / 3)
const start = roots(8, 1 / 2)

const turn = (value: number, by: number) => (value >>> by) | (value << (32 - by))

/** SHA-256 for hosts without WebCrypto, such as the phone. Meant for a few bytes, not for passwords. */
export function sha256(input: Uint8Array): Uint8Array {
  const length = (((input.length + 8) >> 6) + 1) * 64
  const padded = new Uint8Array(length)
  padded.set(input)
  padded[input.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(length - 8, Math.floor(input.length / 2 ** 29))
  view.setUint32(length - 4, input.length << 3)
  const state = [...start]
  const w = new Int32Array(64)
  for (let block = 0; block < length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(block + i * 4)
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15] as number
      const b = w[i - 2] as number
      w[i] =
        (w[i - 16] as number) +
        (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) +
        (w[i - 7] as number) +
        (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10))
    }
    let [a, b, c, d, e, f, g, h] = state as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ]
    for (let i = 0; i < 64; i++) {
      const one =
        (h +
          (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) +
          ((e & f) ^ (~e & g)) +
          (constants[i] as number) +
          (w[i] as number)) |
        0
      const two = ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g
      g = f
      f = e
      e = (d + one) | 0
      d = c
      c = b
      b = a
      a = (one + two) | 0
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries())
      state[i] = ((state[i] as number) + value) | 0
  }
  const result = new Uint8Array(32)
  const out = new DataView(result.buffer)
  for (const [i, value] of state.entries()) out.setInt32(i * 4, value)
  return result
}
