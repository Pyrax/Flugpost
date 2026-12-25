import { UserError } from '../context.ts'
import { lettersOf, type Token } from './wire.ts'

/** Turns what an email holds into text. Emails are older than most ways to write letters, so there are many. */

/** The bytes of a text in which each letter stands for one, see `lettersOf`. */
export const bytesOf = (raw: string | Uint8Array): Uint8Array =>
  typeof raw === 'string' ? Uint8Array.from(raw, (sign) => sign.charCodeAt(0) & 255) : raw

/** Names that only some mail programs use. */
const otherNames: Record<string, string> = {
  cp932: 'shift_jis',
  'iso-2022-jp-ms': 'iso-2022-jp',
  cp936: 'gbk',
  cp949: 'euc-kr',
  cp950: 'big5',
}

/** Many programs write one of these names without looking at the letters. */
const usual = /^((us-)?ascii|iso-8859-1|latin-?1|windows-1252)$/

/** Without a word about the letters, new emails have UTF-8, and old ones what Windows used. */
export function decode(bytes: Uint8Array, charset = ''): string {
  const name = (charset.split('*')[0] as string).trim().toLowerCase()
  if (name && !usual.test(name))
    try {
      return new TextDecoder(otherNames[name] ?? name).decode(bytes)
    } catch {
      // Nobody knows this name.
    }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/**
 * What a page says about its own letters. It was read before it was known, so it cannot be UTF-16. UTF-8 is the first
 * guess anyway, and without this word the second one can still help when it is wrong.
 */
export const charsetIn = (page: Uint8Array): string | undefined =>
  /<meta[^>]*charset=["']?(?!utf|ucs|unicode)([\w-]+)/i.exec(lettersOf(page.subarray(0, 4096)))?.[1]

function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '')
  // A last single letter is what is left of a part that was cut off.
  const whole = clean.length % 4 === 1 ? clean.slice(0, -1) : clean
  return bytesOf(atob(whole))
}

const fromHex = (text: string) =>
  text.replace(/=([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)))

/** Undoes the way in which a part was packed for its journey. */
export function unpack(bytes: Uint8Array, encoding: string): Uint8Array {
  const way = encoding.toLowerCase()
  if (way !== 'base64' && way !== 'quoted-printable') return bytes
  const text = lettersOf(bytes)
  return way === 'base64' ? fromBase64(text) : bytesOf(fromHex(text.replace(/=[ \t]*\r?\n/g, '')))
}

/** Nobody writes a longer header, but some try what happens then. */
const longest = 10_000

/**
 * Some programs leave a question mark as it is, as in =?utf-8?Q?What's_=C3=BCp??=. So a ?= only ends the word when no
 * code such as =C3 begins there. When no such end comes before the next word, the first ?= was the end.
 */
const encoded = /=\?([^?]+)\?([bq])\?((?:(?!=\?).)*?(?=\?=(?![0-9a-f]{2}))|[^?]*)\?=/gi

/** Reads a header such as =?utf-8?Q?Gr=C3=BC=C3=9Fe?=. Words next to each other can share a letter. */
export function readHeader(token: Token | undefined): string {
  if (token === null || token === undefined || Array.isArray(token)) return ''
  const raw = (typeof token === 'string' ? token : lettersOf(token)).slice(0, longest)
  if (!raw.includes('=?')) return decode(bytesOf(raw))
  let text = ''
  let letters = ''
  let charset = ''
  const flush = () => {
    if (letters) text += decode(bytesOf(letters), charset)
    letters = ''
  }
  let at = 0
  for (const word of raw.matchAll(encoded)) {
    const [whole, name = '', way = '', packed = ''] = word
    const between = raw.slice(at, word.index)
    if (between.trim() || (between && at === 0)) {
      flush()
      text += decode(bytesOf(between))
    }
    if (name.toLowerCase() !== charset.toLowerCase()) flush()
    charset = name
    letters +=
      way.toLowerCase() === 'b' ? lettersOf(fromBase64(packed)) : fromHex(packed.replace(/_/g, ' '))
    at = word.index + whole.length
  }
  flush()
  return text + decode(bytesOf(raw.slice(at)))
}

/** On one line, and without signs that turn the direction of a text. */
export const inLine = (text: string) =>
  text
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()

/** Folders have names in a way of writing of their own: "Entw&APw-rfe" is "Entwürfe". */
export const folderName = (name: string): string =>
  name.replace(/&([^&-]*)-/g, (whole, packed: string) => {
    if (!packed) return '&'
    try {
      return new TextDecoder('utf-16be').decode(fromBase64(packed.replace(/,/g, '/')))
    } catch {
      return whole
    }
  })

/** A text inside of a command. Letters beyond ASCII are announced with their length, and the server has to agree. */
export function quoted(text: string): string | { long: string } {
  if (/[\r\n\0]/.test(text)) throw new UserError('This cannot hold more than one line.')
  return /^[\x20-\x7e]*$/.test(text) ? `"${text.replace(/["\\]/g, '\\$&')}"` : { long: text }
}
