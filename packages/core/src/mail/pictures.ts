import { breathe } from '../breathe.ts'
import type { Host } from '../context.ts'
import type { Db, Statement } from '../db.ts'
import type { Mailbox } from './imap.ts'
import { type Part, withoutCodes } from './structure.ts'
import { inTime, lettersOf } from './wire.ts'
import { bytesOf, unpack } from './words.ts'

/**
 * The pictures that came along with an email, attached to it or written into its design. They are loaded together with
 * the email, so showing them asks nobody and the sender learns nothing. The text only has their numbers, such as cid:1,
 * which no browser can load. What is shown for a number is made here from the bytes, and never an address from the
 * email.
 */
export type Pictures = Map<number, string>
/** What the design of an email calls its pictures, and their numbers. */
export type Addresses = Map<string, number>

interface Letter {
  uid: number
  addresses: Addresses
  /** What lies in the email under a name. */
  named: Part[]
}

/** Of one picture and of all in one visit, in letters. Cloudflare has little memory and no room for a larger value. */
const mostFor = ({ visitsAtOnce }: Host) =>
  visitsAtOnce ? { one: 1_900_000, all: 4_000_000 } : { one: 6_000_000, all: 16_000_000 }
/** Of one email. Thousands of tiny ones would use up all that Cloudflare stores on a day. */
const mostPictures = 200
/** Nobody waits longer for the news, also on a slow phone. */
const longest = 60_000

/** Those that every browser shows and that cannot load anything themselves, as an SVG might. Their bytes tell. */
const kinds = Object.entries({
  png: /^\x89PNG/,
  jpeg: /^\xff\xd8\xff/,
  gif: /^GIF8/,
  webp: /^RIFF.{4}WEBP/s,
})
function shownAs(bytes: Uint8Array): string | undefined {
  const start = lettersOf(bytes.subarray(0, 12))
  const [kind] = kinds.find(([, sign]) => sign.test(start)) ?? []
  return kind && `data:image/${kind};base64,${btoa(lettersOf(bytes))}`
}

/** What is written into the design, such as data:image/png;base64,iVBOR... */
function bytesIn(address: string): Uint8Array {
  const [, about = '', text = ''] = /^data:([^,]*),(.*)$/is.exec(address) ?? []
  return unpack(bytesOf(withoutCodes(text)), /;\s*base64\s*$/i.test(about) ? 'base64' : '')
}

/** Loads the pictures of all these emails, the newest first. What is too large, broken or late is left out. */
export async function loadPictures(
  mailbox: Mailbox,
  letters: Letter[],
  host: Host,
): Promise<Pictures[]> {
  const { one, all } = mostFor(host)
  let room = all
  const found = letters.map((): Pictures => new Map())
  const wanted: { uid: number; part: Part; take: (bytes: Uint8Array) => void }[] = []
  for (const [at, { uid, addresses, named }] of letters.entries())
    for (const [address, number] of [...addresses].slice(0, mostPictures)) {
      const take = (bytes: Uint8Array) => {
        const shown = shownAs(bytes)
        // What was not packed for its journey becomes longer here.
        if (shown && shown.length <= one) found[at]?.set(number, shown)
      }
      const isWritten = /^data:/i.test(address)
      const name = withoutCodes(address.slice(4))
      const part = isWritten ? undefined : named.find(({ id }) => id === name)
      const size = isWritten ? address.length : (part?.size ?? Infinity)
      if (size > Math.min(one, room)) continue
      room -= size
      if (part) wanted.push({ uid, part, take })
      else take(bytesIn(address))
    }
  const load = async () => {
    // Programs put them at the same place in each email, so one question brings those of several.
    for (const [path, places] of Map.groupBy(wanted, ({ part }) => part.path)) {
      const uids = [...new Set(places.map(({ uid }) => uid))]
      for (const [uid, bytes] of await mailbox.parts(uids, path, one, new Map())) {
        await breathe()
        // More than was announced has been cut off.
        for (const { part, take } of places.filter((place) => place.uid === uid))
          if (bytes.length < one) take(unpack(bytes, part.encoding))
      }
    }
  }
  // The emails are here already, and are worth more than their pictures.
  await inTime(load(), longest).catch(() => {
    mailbox.isLost = true
  })
  return found
}

/** What the sender says about a picture takes the place of one that is not here. */
export const describeMissing = (html: string, pictures?: Pictures) =>
  html.replace(/<img src="cid:(\d+)"(?: alt="([^"]*)")?[^>]*>/g, (image, number, about = '') =>
    pictures?.has(Number(number)) ? image : ` ${about} `,
  )

/**
 * Stores the pictures of new emails, before the emails themselves, so that none is ever shown without them. A phone gets
 * each portion in one piece and has no room for all at once.
 */
export async function keepPictures(
  db: Db,
  emails: { id: string; pictures?: Pictures }[],
): Promise<void> {
  let portion: Statement[] = []
  let size = 0
  for (const { id, pictures = [] } of emails)
    for (const [number, src] of pictures) {
      portion.push({
        sql: 'INSERT OR REPLACE INTO mail_pictures (article_id, number, src) VALUES (?, ?, ?)',
        params: [id, number, src],
      })
      size += src.length
      if (size < 2_000_000) continue
      await db.batch(portion)
      portion = []
      size = 0
    }
  if (portion.length > 0) await db.batch(portion)
}
