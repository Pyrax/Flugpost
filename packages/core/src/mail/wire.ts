import { UserError } from '../context.ts'

/** A connection to a mail server, encrypted from the first byte. Each host brings its own, see `Host.openMail`. */
export interface Wire {
  /** Also returns when the server has not read it yet. */
  send(text: string): Promise<void>
  /** Waits for what the server says next. Nothing at the end of the connection. */
  receive(): Promise<Uint8Array>
  close(): void
}

/** Text as it comes in, or a longer piece that the server announced with its length. */
export type Piece = string | Uint8Array

/** No email part is asked for in a larger piece. A server that sends more is not one. */
const most = 8_000_000
/** Outside of these pieces. */
const longestLine = 4_000_000
/** Of all answers to one command. Ten long emails are a fourth of it. */
const mostAtOnce = 60_000_000
const patience = 30_000

export const ended = 'The mail server ended the connection.'

/** One letter for each byte, so that nothing is lost before it is clear how the text was written. */
export function lettersOf(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 8192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return text
}

/** Cuts what arrives into lines. */
export class Lines {
  private readonly wire: Wire
  private rest = new Uint8Array(0)
  private room = mostAtOnce

  constructor(wire: Wire) {
    this.wire = wire
  }

  /** The answers to another command follow. */
  begin(): void {
    this.room = mostAtOnce
  }

  /** One answer of the server. It goes on after each announced piece. */
  async next(): Promise<Piece[]> {
    // Even an empty one takes some room.
    this.room -= 200
    const pieces: Piece[] = []
    let size = 0
    for (;;) {
      const line = await this.line()
      pieces.push(line)
      this.room -= line.length
      if (this.room < 0) throw new UserError('The mail server sent more than a mailbox can hold.')
      const length = Number(/\{(\d+)\+?\}$/.exec(line)?.[1] ?? -1)
      if (length < 0) return pieces
      size += length + line.length
      this.room -= length
      if (size > most) throw new UserError('The mail server sent more than an email can hold.')
      pieces.push(await this.bytes(length))
    }
  }

  private async line(): Promise<string> {
    const parts: Uint8Array[] = []
    let size = 0
    for (;;) {
      const end = this.rest.indexOf(10)
      const part = end < 0 ? this.rest : this.rest.subarray(0, end)
      parts.push(part)
      size += part.length
      this.rest = this.rest.subarray(end < 0 ? this.rest.length : end + 1)
      if (end >= 0) return lettersOf(joined(parts, size)).replace(/\r$/, '')
      if (size > longestLine)
        throw new UserError('This server does not speak the language of mail servers.')
      this.rest = await this.more()
    }
  }

  private async bytes(count: number): Promise<Uint8Array> {
    const parts: Uint8Array[] = []
    let missing = count
    while (missing > 0) {
      if (this.rest.length === 0) this.rest = await this.more()
      const part = this.rest.subarray(0, missing)
      parts.push(part)
      missing -= part.length
      this.rest = this.rest.subarray(part.length)
    }
    return joined(parts, count)
  }

  private async more(): Promise<Uint8Array<ArrayBuffer>> {
    const part = await inTime(this.wire.receive())
    if (part.length === 0) throw new NoServer(ended)
    return new Uint8Array(part)
  }
}

function joined(parts: Uint8Array[], size: number): Uint8Array {
  if (parts.length === 1) return parts[0] as Uint8Array
  const all = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

/** It gave no answer at all, which can also mean that this device is offline. */
export class NoServer extends UserError {}

export class TooLate extends NoServer {}

/** Nobody waits for ever for a server that says nothing. */
export async function inTime<T>(work: Promise<T>, time = patience): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const isLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TooLate('The mail server took too long to answer.')), time)
  })
  try {
    return await Promise.race([work, isLate])
  } finally {
    clearTimeout(timer)
  }
}

/** A value in an answer: a word or text, bytes that were announced, nothing, or a list of values. */
export type Token = string | Uint8Array | null | Token[]

const text = /"([^"\\]*(?:\\.[^"\\]*)*)"/y
/** May hold a part in brackets with spaces, such as BODY[HEADER.FIELDS (DATE)]. */
const word = /(?:[^\s()"[\]]|\[[^\]]*\])+/y
const announced = /^\{\d+\+?\}$/

/** Reads the values of an answer, such as `* 12 FETCH (UID 7 ENVELOPE ("..." NIL))`. */
export function readTokens(pieces: Piece[]): Token[] {
  const all: Token[] = []
  const open: Token[][] = [all]
  const add = (token: Token) => open.at(-1)?.push(token)
  for (const piece of pieces) {
    if (typeof piece !== 'string') add(piece)
    else
      for (let at = 0; at < piece.length; ) {
        const sign = piece[at] as string
        if (/[\s()]/.test(sign)) {
          turn(open, sign)
          at++
          continue
        }
        const { token, length } = readToken(piece, at)
        if (token !== undefined) add(token)
        at += length
      }
  }
  return all
}

/** A list begins or ends. */
function turn(open: Token[][], sign: string): void {
  if (sign === ')' && open.length > 1) open.pop()
  if (sign !== '(') return
  const list: Token[] = []
  open.at(-1)?.push(list)
  open.push(list)
  if (open.length > 60) throw new UserError('This email is built in a way that nobody can read.')
}

/** The text or word at this place. A length that was announced only says that a piece follows. */
function readToken(line: string, at: number): { token?: string | null; length: number } {
  const isText = line[at] === '"'
  const pattern = isText ? text : word
  pattern.lastIndex = at
  const [whole, inside = ''] = pattern.exec(line) ?? []
  if (!whole) throw new UserError('The mail server answered in a way that nobody can read.')
  const { length } = whole
  if (isText) return { token: inside.replace(/\\(.)/g, '$1'), length }
  if (announced.test(whole)) return { length }
  return { token: whole.toUpperCase() === 'NIL' ? null : whole, length }
}
