/** Text to UTF-8 and back. Android decodes other charsets before a page arrives here. */
export class Encoder {
  readonly encoding = 'utf-8'
  encode(text = ''): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(text.length * 3)
    let at = 0
    for (let index = 0; index < text.length; index++) {
      let code = text.codePointAt(index) ?? 0
      if (code > 0xffff) index++
      else if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd
      if (code < 0x80) bytes[at++] = code
      else if (code < 0x800) {
        bytes[at++] = 0xc0 | (code >> 6)
        bytes[at++] = 0x80 | (code & 63)
      } else if (code < 0x10000) {
        bytes[at++] = 0xe0 | (code >> 12)
        bytes[at++] = 0x80 | ((code >> 6) & 63)
        bytes[at++] = 0x80 | (code & 63)
      } else {
        bytes[at++] = 0xf0 | (code >> 18)
        bytes[at++] = 0x80 | ((code >> 12) & 63)
        bytes[at++] = 0x80 | ((code >> 6) & 63)
        bytes[at++] = 0x80 | (code & 63)
      }
    }
    return bytes.slice(0, at)
  }
}

export class Decoder {
  readonly encoding: string
  private rest: number[] = []
  private isStart = true
  constructor(label = 'utf-8') {
    this.encoding = label.toLowerCase()
    if (!['utf-8', 'utf8', 'latin1', 'windows-1252'].includes(this.encoding))
      throw new RangeError(`Unknown charset: ${label}`)
  }
  decode(input?: ArrayBuffer | ArrayBufferView, { stream = false } = {}): string {
    const view =
      input === undefined
        ? new Uint8Array()
        : input instanceof ArrayBuffer
          ? new Uint8Array(input)
          : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    const codes: number[] = []
    let text = ''
    const push = (code: number) => {
      codes.push(code)
      if (codes.length > 4096) text += String.fromCodePoint(...codes.splice(0))
    }
    if (!this.encoding.startsWith('utf')) {
      for (const byte of view) push(byte)
      return text + String.fromCodePoint(...codes)
    }
    const bytes = this.rest.length > 0 ? Uint8Array.from([...this.rest, ...view]) : view
    this.rest = []
    let at = 0
    // The byte order mark is no part of the text, but only at its start.
    if (this.isStart && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) at = 3
    if (bytes.length > 2) this.isStart = !stream
    while (at < bytes.length) {
      const first = bytes[at] as number
      const length =
        first < 0x80
          ? 1
          : first < 0xc2
            ? 0
            : first < 0xe0
              ? 2
              : first < 0xf0
                ? 3
                : first < 0xf5
                  ? 4
                  : 0
      if (length <= 1) {
        push(length ? first : 0xfffd)
        at++
        continue
      }
      if (at + length > bytes.length && stream) {
        this.rest = Array.from(bytes.subarray(at))
        break
      }
      let code = first & (0xff >> (length + 1))
      let read = 1
      while (read < length && ((bytes[at + read] ?? 0) & 0xc0) === 0x80)
        code = (code << 6) | ((bytes[at + read++] as number) & 63)
      push(read === length ? code : 0xfffd)
      at += read
    }
    return text + String.fromCodePoint(...codes)
  }
}

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toBase64(text: string): string {
  let out = ''
  for (let at = 0; at < text.length; at += 3) {
    const [a = 0, b, c] = [0, 1, 2].map((step) =>
      at + step < text.length ? text.charCodeAt(at + step) : undefined,
    )
    const bits = (a << 16) | ((b ?? 0) << 8) | (c ?? 0)
    out += letters[bits >> 18]
    out += letters[(bits >> 12) & 63]
    out += b === undefined ? '=' : letters[(bits >> 6) & 63]
    out += c === undefined ? '=' : letters[bits & 63]
  }
  return out
}

export function fromBase64(text: string): string {
  let out = ''
  let bits = 0
  let count = 0
  for (const char of text.replace(/[\s=]/g, '')) {
    const value = letters.indexOf(char)
    if (value < 0) throw new Error('This is not base64.')
    bits = (bits << 6) | value
    count += 6
    if (count >= 8) {
      count -= 8
      out += String.fromCharCode((bits >> count) & 255)
    }
  }
  return out
}
