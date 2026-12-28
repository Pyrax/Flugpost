import { sideBySide } from '../breathe.ts'
import { inFolder } from '../connecting.ts'
import { gistOf } from '../content/edits.ts'
import { parseContent } from '../content/nodes.ts'
import { teaserWords } from '../content/whole.ts'
import type { Context } from '../context.ts'
import type { FilePlace } from '../exchange.ts'
import { hashId } from '../id.ts'
import { isNoMail } from '../mail/privacy.ts'
import { type Bundle, day, hour, isComplete, newsDays } from './names.ts'
import { type Entry, unpack } from './pack.ts'
import { newest } from './start.ts'

/** Tells one text from another. What makes no difference for a reader makes none for it. */
export const printOf = (html: string) => hashId(gistOf(parseContent(html))).slice(0, 11)

/**
 * Joins what the indexes of all devices say. Each of them is loaded once, because what it holds never changes, and what
 * is gone from the storage is forgotten.
 */
export async function readIndexes(
  context: Context,
  place: FilePlace,
  bundles: Bundle[],
): Promise<void> {
  const { db, userId } = context
  const rows = await db.all<{ file: string; isEarly: number }>(
    // Where a time lay ahead, this clock may have been behind. So such an index is read again once that time has come.
    "SELECT file, at > 0 AND at <= ? AS isEarly FROM shared_texts WHERE user_id = ? AND article_id = ''",
    [context.now() + hour, userId],
  )
  const known = new Set(rows.flatMap(({ file, isEarly }) => (isEarly ? [] : [file])))
  const there = bundles.filter(isComplete)
  const unread = there.filter(({ key }) => !known.has(key))
  // A new browser has to read dozens of them before its first text can come.
  if (unread.length > 0)
    await inFolder(context, place, (folder) => {
      const read = async ({ key, index }: Required<Bundle>) => {
        const text = await folder.read(index)
        // Otherwise, another device has just put its small files together.
        if (text !== undefined) await noteIndex(context, key, (await unpack('index', text)) ?? [])
      }
      return sideBySide(
        unread.map((bundle) => () => read(bundle)),
        4,
      )
    })
  // At last, because a new file may have the same texts as those that are gone.
  const names = new Set(there.map(({ key }) => key))
  if (rows.some(({ file }) => !names.has(file)))
    await db.run(
      'DELETE FROM shared_texts WHERE user_id = ? AND file NOT IN (SELECT value FROM json_each(?))',
      [userId, JSON.stringify([...names])],
    )
}

/** One that nobody can read counts as empty, and is not loaded again. */
export function noteIndex(
  { db, userId, now }: Context,
  key: string,
  entries: Entry[],
): Promise<void> {
  // A clock that was ahead would make a text the newest one for ever. So nobody knows when that one was loaded.
  const isAhead = (at: number) => at > now() + hour
  const rows = entries.map(([id, at, ...rest]) => [id, isAhead(at) ? 0 : at, ...rest])
  const latest = Math.max(0, ...entries.map(([, at]) => at).filter(isAhead))
  return db.run(
    `INSERT OR REPLACE INTO shared_texts (user_id, article_id, file, at, print, words)
      SELECT ?, value ->> 0, ?, value ->> 1, value ->> 2, value ->> 3 FROM json_each(?)`,
    [userId, key, JSON.stringify([['', latest, '', 0], ...rows])],
  )
}

/** The same goes for what this device has loaded or noted itself while its clock was ahead. */
export async function mendTimes({ db, userId, now }: Context): Promise<void> {
  const latest = now() + hour
  await db.batch([
    { sql: 'UPDATE articles SET edited_at = ? WHERE edited_at > ?', params: [now(), latest] },
    {
      // Whatever its time was, it came after the last edit.
      sql: `UPDATE articles SET full_at = max(published_at, iif(full_outdated = 1, 0, ifnull(edited_at, 0)))
        WHERE full_at > ?`,
      params: [latest],
    },
    {
      sql: "UPDATE shared_texts SET at = 0 WHERE user_id = ? AND at > ? AND article_id <> ''",
      params: [userId, latest],
    },
    { sql: 'DELETE FROM loaded_ahead WHERE at > ?', params: [latest] },
  ])
}

/**
 * SQL for whether a text of the article `a` that is as new is in the storage, or word from another device that the
 * website has no more than the feed. It takes the person.
 */
export const isShared = (at: string, which = 'true') =>
  `EXISTS (SELECT 1 FROM shared_texts t WHERE t.user_id = ? AND t.article_id = a.id AND t.at >= ${at} AND ${which})`

/** SQL for the order of what several devices know of the same article. A text is better than no text, and a later one too. */
export const bestFirst = "t.print = '', t.at DESC, t.file"

/** What this device knows of an article that is of use in the storage. */
export interface Wanted {
  n: number
  id: string
  /** When its whole text was loaded. Where the website has no more than the feed, when the article came or was edited. */
  at: number
  /** Whether it is missing in the storage. */
  isMissing: number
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
  const cameAt = 'max(a.fetched_at, ifnull(a.edited_at, 0))'
  const find = (index: string, at: string, which: string, isMissing: string) =>
    db.all<Wanted & Ranked>(
      `WITH ${newest} SELECT a.n, a.id, ${at} AS at, a.words, ${rankOf} AS rank, ${isMissing} AS isMissing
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
      'a.full_at IS NOT NULL AND a.full_content IS NOT NULL',
      // One from after an edit is worth more, as soon as someone loads it. Another device may only have got the beginning.
      `a.full_outdated <> 1 AND NOT ${isShared('a.full_at', "t.print <> '' AND t.words >= a.words / 2")}`,
    ),
    find('articles_in_part', cameAt, `a.is_whole = 1 AND ${isInPart}`, `NOT ${isShared(cameAt)}`),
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
