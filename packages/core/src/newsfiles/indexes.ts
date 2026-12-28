import { inFolder } from '../connecting.ts'
import { gistOf } from '../content/edits.ts'
import { parseContent } from '../content/nodes.ts'
import { teaserWords } from '../content/whole.ts'
import type { Context } from '../context.ts'
import type { FilePlace } from '../exchange.ts'
import { hashId } from '../id.ts'
import { isNoMail } from '../mail/privacy.ts'
import { type Bundle, day, hour, newsDays } from './names.ts'
import { type Entry, unpack } from './pack.ts'
import { newest } from './start.ts'

/** Tells one text from another. What makes no difference for a reader makes none for it. */
export const printOf = (html: string) => hashId(gistOf(parseContent(html))).slice(0, 11)

/**
 * Joins what the indexes of all devices say. Each of them is loaded once, because what it holds never changes, and what
 * is gone from the storage is forgotten. Returns false when the person has chosen another storage.
 */
export async function readIndexes(
  context: Context,
  place: FilePlace,
  bundles: Bundle[],
): Promise<boolean> {
  const { db, userId } = context
  const rows = await db.all<{ file: string; isEarly: number }>(
    // Where a time lay ahead, this clock may have been behind. So such an index is read again once that time has come.
    "SELECT file, at > 0 AND at <= ? AS isEarly FROM shared_texts WHERE user_id = ? AND article_id = ''",
    [context.now() + hour, userId],
  )
  const known = new Set(rows.flatMap(({ file, isEarly }) => (isEarly ? [] : [file])))
  const there = bundles.filter(({ texts, index }) => texts && index)
  for (const { key, index } of there) {
    if (known.has(key) || !index) continue
    const text = await inFolder(context, place, async (folder) => ({
      is: await folder.read(index),
    }))
    if (!text) return false
    // Another device has just put its small files together.
    if (text.is !== undefined) await noteIndex(context, key, (await unpack('index', text.is)) ?? [])
  }
  // At last, because a new file may have the same texts as those that are gone.
  const names = new Set(there.map(({ key }) => key))
  if (rows.some(({ file }) => !names.has(file)))
    await db.run(
      'DELETE FROM shared_texts WHERE user_id = ? AND file NOT IN (SELECT value FROM json_each(?))',
      [userId, JSON.stringify([...names])],
    )
  return true
}

/**
 * One that nobody can read counts as empty, and is not loaded again. A text that is here already is not loaded again
 * either when it comes in another file.
 */
export const noteIndex = async (
  { db, userId, now }: Context,
  key: string,
  entries: Entry[],
): Promise<void> => {
  const latest = Math.max(0, ...entries.map(([, at]) => at))
  await db.run(
    // A clock that was ahead would make a text the newest one for ever. So nobody knows when that one was loaded.
    `INSERT OR REPLACE INTO shared_texts (user_id, article_id, file, at, print, words, done)
      SELECT ?, value ->> 0, ?, iif(value ->> 1 > ?, 0, value ->> 1), value ->> 2, value ->> 3,
        EXISTS (SELECT 1 FROM shared_texts t WHERE t.user_id = ? AND t.article_id = value ->> 0 AND t.done = 1
          AND t.at >= value ->> 1 AND t.print = value ->> 2) FROM json_each(?)`,
    [userId, key, now() + hour, userId, JSON.stringify([['', 0, '', 0], ...entries])],
  )
  if (latest > now() + hour)
    await db.run(
      "UPDATE shared_texts SET at = ? WHERE user_id = ? AND article_id = '' AND file = ?",
      [latest, userId, key],
    )
}

/** The same goes for what this device has loaded or noted itself while its clock was ahead. */
export async function mendTimes({ db, userId, now }: Context): Promise<void> {
  const latest = now() + hour
  await db.batch([
    { sql: 'UPDATE articles SET full_at = published_at WHERE full_at > ?', params: [latest] },
    {
      sql: "UPDATE shared_texts SET at = 0 WHERE user_id = ? AND at > ? AND article_id <> ''",
      params: [userId, latest],
    },
    { sql: 'DELETE FROM loaded_ahead WHERE at > ?', params: [latest] },
  ])
}

/**
 * SQL for whether a text that is as new is in the storage, or word from another device that the website has no more
 * than the feed. It takes the person.
 */
export const isShared = (article: string, at: string) =>
  `EXISTS (SELECT 1 FROM shared_texts t WHERE t.user_id = ? AND t.article_id = ${article} AND t.at >= ${at})`

/** SQL for the order of what several devices know of the same article. A text is better than no text, and a later one too. */
export const bestFirst = "t.print = '', t.at DESC, t.file"

/** What this device knows of an article that is of use in the storage. */
export interface Wanted {
  n: number
  id: string
  /** When its whole text was loaded. Where the website has no more than the feed, when the article came or was edited. */
  at: number
  words: number
  /** The text is from before an edit. The one after it is worth more, as soon as someone loads that. */
  isOutdated: number
  isThere: number
}

/** More words than that are too much for a storage. Packed, they are three to four megabytes. */
const mostWords = 1_000_000

interface Ranked {
  id: string
  words: number
  rank: number
}

/**
 * SQL for what comes first when there is no room for all. It is the same on every device, or one of them would load
 * again what another one has just removed.
 */
export const rankOf = 'max(a.published_at, ifnull(m.opened_at, 0))'

/** Where the room for texts ends. Those of all devices count, and only what has a higher rank is wanted. */
function limitOf(texts: Ranked[], most = mostWords): number {
  let held = 0
  for (const { words, rank } of texts.toSorted((a, b) => b.rank - a.rank)) {
    // Pictures and links take room as well.
    held += words + 100
    if (held > most) return rank
  }
  return -1
}

const readShared = ({ db, userId }: Context) =>
  db.all<Ranked>(
    `SELECT a.id, max(t.words) AS words, ${rankOf} AS rank FROM shared_texts t
        CROSS JOIN articles a ON a.id = t.article_id LEFT JOIN marks m ON m.user_id = t.user_id AND m.article_id = a.id
      WHERE t.user_id = ? AND t.print <> '' GROUP BY a.id`,
    [userId],
  )

/** Where the room ends for texts that nobody has loaded yet. One that only just fits would soon have to go again. */
export const readLimit = async (context: Context): Promise<number> =>
  limitOf(await readShared(context), mostWords * 0.95)

/**
 * What this device has of the last days and of the newest of every feed, as in a start, and what someone has loaded in
 * the last days, however old it is.
 */
export async function findWanted(context: Context): Promise<Wanted[]> {
  const { db, userId, now } = context
  const since = now() - newsDays * day
  const find = (index: string, at: string, isOutdated: string, which: string, isThere: string) =>
    db.all<Wanted & Ranked>(
      `WITH ${newest} SELECT a.n, a.id, ${at} AS at, a.words, ${isOutdated} AS isOutdated, ${rankOf} AS rank,
          ${isShared('a.id', `${at} AND ${isThere}`)} AS isThere
        FROM articles a INDEXED BY ${index} CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id
          LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
        WHERE ${which} AND s.deleted = 0 AND ${isNoMail('a.feed_id')}
          AND (max(${at}, a.fetched_at) > ? OR a.n IN newest)`,
      [userId, userId, userId, since],
    )
  const [texts, others, shared] = await Promise.all([
    find(
      'articles_whole',
      'a.full_at',
      'a.full_outdated > 0',
      'a.full_at IS NOT NULL AND a.full_content IS NOT NULL',
      // Another device may only have got the beginning.
      "t.print <> '' AND t.words >= a.words / 2",
    ),
    find(
      'articles_in_part',
      'max(a.fetched_at, ifnull(a.edited_at, 0))',
      '0',
      `a.is_whole = 1 AND ${isInPart}`,
      'true',
    ),
    readShared(context),
  ])
  const own = new Set(texts.map(({ id }) => id))
  const limit = limitOf([...texts, ...shared.filter(({ id }) => !own.has(id))])
  // The newest articles are in the newest files.
  const inOrder = texts.toSorted((a, b) => b.rank - a.rank)
  return [...inOrder.filter(({ rank }) => rank > limit), ...others]
}

/** SQL for an article of which only a teaser is here, or all that there is, as in the index of the same name. */
export const isInPart = `a.full_content IS NULL AND a.url IS NOT NULL AND (a.words < ${teaserWords} OR a.is_whole = 1)`
