import { breathe } from '../breathe.ts'
import { parseContent } from '../content/nodes.ts'
import { countWords, escapeHtml, excerpt, toText } from '../content/text.ts'
import { type System, UserError } from '../context.ts'
import { chunk, first } from '../db.ts'
import type { ParsedArticle, ParsedFeed } from '../feed/parse.ts'
import { type Choice, fits, readChoice } from './choice.ts'
import type { Head, Mailbox } from './imap.ts'
import { beginningOf, readDesign, readPlain } from './letter.ts'
import { type Post, readAccounts } from './post.ts'
import { type Contents, contentsOf, type Part } from './structure.ts'
import { decode, unpack } from './words.ts'

/** So many of the newest emails are looked at when a feed begins. */
export const looksAt = 500
/** So many of those that fit become articles then, and at most so many later. */
const atFirst = 50
const later = 200
/** A phone that was off for months does not catch up with everything. */
const mostNew = 3000
/** Of each text. The longest newsletters have a tenth of it. */
const longest = 1_500_000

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
  { db }: System,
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
    const { found, position } = await lookFor(mailbox, choice, feed.etag ?? '')
    return { parsed: { title: feed.title, articles: await readAll(mailbox, found) }, position }
  })
}

/** Goes on where the last visit ended. A folder whose emails got new numbers is read anew. */
async function lookFor(mailbox: Mailbox, choice: Choice, last: string) {
  const { count, validity } = await mailbox.open(choice.folder)
  const [known, place] = last.split(':')
  const isFirst = known !== validity
  const start = isFirst ? 0 : Number(place)
  const heads = isFirst
    ? await mailbox.heads({ newest: looksAt, count })
    : await mailbox.heads({ uids: (await mailbox.since(start + 1)).slice(-mostNew) })
  const end = Math.max(start, ...heads.map(({ uid }) => uid))
  const older = isFirst && count > looksAt ? await lookBack(mailbox, choice, heads) : []
  return {
    found: [...older, ...heads]
      .filter((head) => fits(choice, head))
      .sort((a, b) => b.uid - a.uid)
      .slice(0, isFirst ? atFirst : later),
    position: `${validity}:${end}`,
  }
}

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

async function readAll(mailbox: Mailbox, heads: Head[]): Promise<ParsedArticle[]> {
  const structures = await mailbox.structures(heads.map(({ uid }) => uid))
  const letters = heads.map((head) => ({ head, contents: contentsOf(structures.get(head.uid)) }))
  // Most emails keep their text at the same place, so one question brings it for several.
  const texts = new Map<string, Uint8Array>()
  const wanted = letters.flatMap(({ head, contents }) =>
    contents.texts.slice(0, 5).map(({ path }) => ({ uid: head.uid, path })),
  )
  for (const [path, places] of Map.groupBy(wanted, (place) => place.path))
    for (const uids of chunk(
      places.map(({ uid }) => uid),
      10,
    ))
      for (const [uid, bytes] of await mailbox.parts(uids, path, longest))
        texts.set(`${uid} ${path}`, bytes)
  const articles: ParsedArticle[] = []
  for (const { head, contents } of letters) {
    articles.push(toArticle(head, contents, (path) => texts.get(`${head.uid} ${path}`)))
    await breathe()
  }
  return articles
}

const locked = 'This email is encrypted. Only the mail program that has its key can show it.'

function toArticle(
  { uid, messageId, subject, from, arrivedAt }: Head,
  { texts, files, isLocked }: Contents,
  bytesAt: (path: string) => Uint8Array | undefined,
): ParsedArticle {
  const read = texts.map((part) => readPart(part, bytesAt(part.path)))
  const content = [
    ...read.map(({ html }) => html),
    isLocked && `<p>${locked}</p>`,
    files.length > 0 && `<p>📎 ${escapeHtml(files.join(', '))}</p>`,
  ]
    .filter(Boolean)
    .join('')
  const text = toText(parseContent(content))
  const preview = read.find((part) => part.preview.length > 20)?.preview
  return {
    guid: messageId || `${uid}`,
    title: subject || excerpt(text, 90) || from.name || from.address,
    excerpt: excerpt(preview ?? beginningOf(content)),
    content,
    text,
    author: from.name || from.address || undefined,
    tags: [],
    words: countWords(text),
    publishedAt: arrivedAt,
  }
}

function readPart({ type, encoding, charset, isFlowed }: Part, bytes?: Uint8Array) {
  if (!bytes) return { html: '', preview: '' }
  const text = decode(unpack(bytes, encoding), charset)
  return type === 'text/html' ? readDesign(text) : { html: readPlain(text, isFlowed), preview: '' }
}
