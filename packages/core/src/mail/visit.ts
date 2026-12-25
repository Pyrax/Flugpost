import { breathe } from '../breathe.ts'
import { parseContent } from '../content/nodes.ts'
import { countWords, escapeHtml, excerpt, toText } from '../content/text.ts'
import { type Host, type System, UserError } from '../context.ts'
import { chunk, first } from '../db.ts'
import type { ParsedArticle, ParsedFeed } from '../feed/parse.ts'
import { type Choice, fits, readChoice } from './choice.ts'
import type { Head, Mailbox } from './imap.ts'
import { beginningOf, readDesign, readPlain, unfold } from './letter.ts'
import { describeMissing, loadPictures, type Pictures } from './pictures.ts'
import { type Post, readAccounts } from './post.ts'
import { type Contents, contentsOf, namedIn, type Part } from './structure.ts'
import { charsetIn, decode, unpack } from './words.ts'

/** So many of the newest emails are looked at when a feed begins. */
export const looksAt = 500
/** So many of those that fit become articles then, and at most so many later. */
export const atFirst = 50
const later = 200
/** A phone that was off for months does not catch up with everything. */
const mostNew = 3000
/** Of each text. The longest newsletters have a tenth of it. */
const longest = 1_500_000
/** Most emails have one text. The digest of a mailing list has one for each email in it. */
const mostTexts = 30
/** An email that the server refuses is asked for again for so long. Most problems of a server are over by then. */
const patience = 3 * 86_400_000

interface Feed {
  id: string
  title: string
  /** The choice, as JSON. */
  mail: string | null
  /** Up to where the folder was read. */
  etag: string | null
}

/** Looks for new emails that fit the choice of a feed. */
export async function visitMail(
  { db, now, host }: System,
  post: Post,
  feed: Feed,
): Promise<{ parsed: ParsedFeed; position: string }> {
  const choice = readChoice(feed.mail)
  const reader = await first<{ userId: string }>(
    db,
    'SELECT user_id AS userId FROM subscriptions WHERE feed_id = ? AND deleted = 0',
    [feed.id],
  )
  const accounts = reader ? await readAccounts({ db, userId: reader.userId }) : []
  const account = accounts.find(({ id }) => id === choice?.mailbox)
  if (!choice || !reader || !account)
    throw new UserError('The mailbox of this feed is no longer connected.')
  return post.use(reader.userId, account, async (mailbox) => {
    const { found, position, waiting, isWell } = await lookFor(mailbox, choice, feed.etag ?? '')
    const articles = await readAll(mailbox, found, host)
    const later = stillWaiting(mailbox, waiting, now(), isWell ? patience : Infinity)
    const here = articles.filter((_, index) => !later.has((found[index] as Head).uid))
    if (articles.length > 0 && here.length === 0) assertWell(mailbox, waiting)
    return {
      parsed: { title: feed.title, articles: here },
      position: later.size > 0 ? `${position}:${writeWaiting(later)}` : position,
    }
  })
}

/** The numbers of emails that the server refused, and since when. */
type Waiting = Map<number, number>

/** Such as 12@1798027200000,15@1798030800000 */
const readWaiting = (text = ''): Waiting =>
  new Map(
    text
      .split(',')
      .filter(Boolean)
      .map((one) => one.split('@').map(Number) as [number, number]),
  )
const writeWaiting = (waiting: Waiting) => [...waiting].map((one) => one.join('@')).join()

const stillWaiting = ({ refused }: Mailbox, waiting: Waiting, now: number, most: number): Waiting =>
  new Map(
    [...refused.keys()]
      .map((uid): [number, number] => [uid, waiting.get(uid) ?? now])
      .filter(([, since]) => now - since < most),
  )

/** One email can be damaged. But when several new ones are refused and no other came, the server is not well. */
function assertWell({ refused }: Mailbox, waiting: Waiting): void {
  const [problem, another] = [...refused].flatMap(([uid, said]) => (waiting.has(uid) ? [] : [said]))
  if (problem && another) throw problem
}

/** Goes on where the last visit ended. A folder whose emails got new numbers is read anew. */
async function lookFor(mailbox: Mailbox, choice: Choice, last: string) {
  const { count, validity } = await mailbox.open(choice.folder)
  const [known, place, refused] = last.split(':')
  const isFirst = known !== validity
  const start = isFirst ? 0 : Number(place)
  const waiting = readWaiting(isFirst ? '' : refused)
  const uids = isFirst ? [] : (await mailbox.since(start + 1)).slice(-mostNew)
  const heads = await mailbox.heads(
    isFirst ? { newest: looksAt, count } : { uids: [...waiting.keys(), ...uids] },
  )
  if (heads.length === 0) assertWell(mailbox, waiting)
  const older = isFirst && count > looksAt ? await lookBack(mailbox, choice, heads) : []
  return {
    found: [...older, ...heads]
      .filter((head) => fits(choice, head))
      .sort((a, b) => b.uid - a.uid)
      .slice(0, isFirst ? atFirst : later)
      .map((head) => (isFirst ? head : { ...head, sentAt: timeOf(head) })),
    position: `${validity}:${Math.max(start, ...uids, ...heads.map(({ uid }) => uid), ...mailbox.refused.keys())}`,
    waiting,
    /** The server hands out others. Only then a refusal says something about an email. */
    isWell: heads.length > 0,
  }
}

/** Something new from a camera whose clock stands at the year 2000 would never be seen. */
const timeOf = ({ sentAt, arrivedAt }: Head) =>
  arrivedAt - sentAt > 7 * 86_400_000 ? arrivedAt : sentAt

/** A monthly letter would hardly be among the newest emails. The server finds it, although not every server is good at it. */
export async function lookBack(mailbox: Mailbox, choice: Choice, newest: Head[]): Promise<Head[]> {
  if (choice.from.length + choice.subject.length === 0) return []
  const oldest = Math.min(...newest.map(({ uid }) => uid))
  const uids = await mailbox.find(choice).catch(() => [])
  return mailbox.heads({
    uids: uids
      .filter((uid) => uid < oldest)
      .sort((a, b) => a - b)
      .slice(-2 * atFirst),
  })
}

async function readAll(mailbox: Mailbox, heads: Head[], host: Host): Promise<ParsedArticle[]> {
  const structures = await mailbox.structures(heads.map(({ uid }) => uid))
  const letters = heads.map((head) => {
    const structure = structures.get(head.uid)
    return { head, structure, contents: structure && contentsOf(structure) }
  })
  // Most emails keep their text at the same place, so one question brings it for several.
  const texts = new Map<string, Uint8Array>()
  const wanted = letters.flatMap(({ head, contents }) =>
    (contents?.texts ?? []).slice(0, mostTexts).map(({ path }) => ({ uid: head.uid, path })),
  )
  for (const [path, places] of Map.groupBy(wanted, (place) => place.path))
    for (const uids of chunk(
      places.map(({ uid }) => uid),
      10,
    ))
      for (const [uid, bytes] of await mailbox.parts(uids, path, longest))
        texts.set(`${uid} ${path}`, bytes)
  const readings: (Reading | undefined)[] = []
  for (const { head, contents } of letters) {
    const bytesAt = (path: string) => texts.get(`${head.uid} ${path}`)
    // Some emails have no text. This one has, but the server keeps it back.
    const isRefused =
      mailbox.refused.has(head.uid) && !contents?.texts.some(({ path }) => bytesAt(path))
    readings.push(isRefused ? undefined : contents && read(contents, bytesAt))
    await breathe()
  }
  const pictures = await loadPictures(
    mailbox,
    letters.map(({ head, structure }, index) => ({
      uid: head.uid,
      addresses: readings[index]?.addresses ?? [],
      named: structure ? namedIn(structure) : [],
    })),
    host,
  )
  return heads.map((head, index) => toArticle(head, readings[index], pictures[index]))
}

const locked = 'This email is encrypted. Only the mail program that has its key can show it.'
const signed =
  'This email is signed in a way that Flugpost cannot open. Your mail program may show it.'
const missing = 'Not all pictures that came with this email are here. Your mail program shows them.'
const strange =
  'This email is built in a way that Flugpost cannot read. Your mail program may show it.'

interface Reading {
  content: string
  preview?: string
  /** What the design calls the pictures that came along. */
  addresses?: string[]
}

/** Nothing when the email is broken. It must not keep the others away. */
function read(
  { texts, files, isLocked, isSigned }: Contents,
  bytesAt: (path: string) => Uint8Array | undefined,
): Reading | undefined {
  try {
    const addresses: string[] = []
    const parts = texts.map((part) => readPart(part, addresses, bytesAt(part.path)))
    return {
      content: [
        ...parts.map(({ html }) => html),
        isLocked && `<p>${locked}</p>`,
        isSigned && `<p>${signed}</p>`,
        files.length > 0 && `<p>📎 ${escapeHtml(files.join(', '))}</p>`,
      ]
        .filter(Boolean)
        .join(''),
      preview: parts.find((part) => part.preview.length > 20)?.preview,
      addresses,
    }
  } catch {
    return undefined
  }
}

function toArticle(
  { sign, subject, from, sentAt }: Head,
  { content: html, preview, addresses = [] }: Reading = { content: `<p>${strange}</p>` },
  pictures?: Pictures,
): ParsedArticle {
  const isWhole = addresses.length === (pictures?.size ?? 0)
  const content = describeMissing(html, pictures)
  const text = toText(parseContent(content))
  return {
    guid: sign,
    title: subject || excerpt(text, 90) || from.name || from.address,
    excerpt: excerpt(preview ?? beginningOf(content)),
    content: isWhole ? content : `${content}<p>${missing}</p>`,
    text,
    author: from.name || from.address || undefined,
    tags: [],
    words: countWords(text),
    publishedAt: sentAt,
    pictures,
  }
}

/** Whether an email that is here already also belongs to another choice. */
export const stillFits = (
  choice: Choice,
  { guid, author }: { guid: string; author: string | null },
) => {
  const [address = '', , , subject = ''] = guid.split('\n')
  return fits(choice, { from: { name: author ?? '', address }, subject })
}

function readPart(part: Part, addresses: string[], bytes?: Uint8Array) {
  const { type, encoding, charset, isFlowed, isGlued, subject } = part
  const title = subject ? `<h2>${escapeHtml(subject)}</h2>` : ''
  const nothing = { html: title, preview: '' }
  if (!bytes) return nothing
  const letters = unpack(bytes, encoding)
  // Servers say us-ascii when the email says nothing.
  const isSaid = !/^(us-ascii)?$/i.test(charset)
  const text = decode(letters, type === 'text/html' && !isSaid ? charsetIn(letters) : charset)
  if (type !== 'text/html')
    return { ...nothing, html: title + readPlain(isFlowed ? unfold(text, isGlued) : text) }
  const { html, preview } = readDesign(text, addresses)
  return { html: title + html, preview }
}
