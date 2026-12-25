import { chunk, type Db, marks, runAll } from './db.ts'
import { feedId } from './feed/parse.ts'
import { copyId, realId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { isReachable } from './readers.ts'
import type { Snapshot } from './snapshot.ts'

type Mark = Snapshot['marks'][number]
/**
 * A copy stays beside the article of the feed as long as others must not see its text. Then both are read, but not twice
 * for the statistics.
 */
const onlyRead = ([id, read, , , , at]: Mark): Mark => [id, read, null, null, 0, at, null, 0, 0]

/**
 * Articles that no feed of this server brought are one person's word, and their ids can be guessed. Everyone gets a
 * copy of their own, so nobody writes into the bookmarks of others.
 */
export async function withCopies(db: Db, userId: string, snapshot: Snapshot): Promise<Snapshot> {
  // Naming an article opens nothing: no copy of someone else, and no email, because those never travel.
  const isForeign = (id: string) => id !== realId(id) || isMail(id)
  const bookmarks = snapshot.bookmarks.filter(({ id }) => !isForeign(id))
  const closed = await closedTo(db, userId, snapshot)
  const known = new Set<string>()
  for (const ids of chunk(bookmarks.map(({ id }) => id))) {
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM articles a JOIN feeds f ON f.id = a.feed_id WHERE a.id IN (${marks(ids.length)})
        AND f.url NOT LIKE '%#only-%'`,
      ids,
    )
    for (const { id } of rows) if (!closed.has(id)) known.add(id)
  }
  const own = await Promise.all(
    articlesOf(snapshot).map((articles) =>
      db.all<{ id: string }>(
        'SELECT article_id AS id FROM marks WHERE user_id = ? AND article_id IN (SELECT value || ? FROM json_each(?))',
        [userId, copyId('', userId), articles],
      ),
    ),
  )
  const copies = new Map(own.flat().map(({ id }) => [realId(id), id]))
  const fresh = bookmarks.filter(({ id }) => !known.has(id) && !copies.has(id))
  for (const { id } of fresh) copies.set(id, copyId(id, userId))
  // What came before the bookmark belongs to the copy as well.
  await runAll(
    db,
    fresh.flatMap(({ id }) =>
      ['marks', 'ai_texts', 'versions'].map((table) => ({
        sql: `UPDATE OR IGNORE ${table} SET article_id = ? WHERE user_id = ? AND article_id = ?`,
        params: [copyId(id, userId), userId, id],
      })),
    ),
  )
  const isOpen = (id: string) => !isForeign(id) && (copies.has(id) || !closed.has(id))
  const idHere = (id: string) => copies.get(id) ?? id
  const isTwice = (id: string) => copies.has(id) && !closed.has(id)
  const translate = <Entry extends { id: string }>(entries: Entry[]) =>
    entries.filter(({ id }) => isOpen(id)).map((entry) => ({ ...entry, id: idHere(entry.id) }))
  return {
    ...snapshot,
    marks: snapshot.marks
      .filter(([id]) => isOpen(id))
      .flatMap((mark): Mark[] => {
        const [id, ...rest] = mark
        return [[idHere(id), ...rest], ...(isTwice(id) ? [onlyRead(mark)] : [])]
      }),
    bookmarks: translate(bookmarks),
    versions: translate(snapshot.versions ?? []),
    readTexts: snapshot.readTexts?.map(([id, at]) => [idHere(id), at]),
    notes: snapshot.notes?.map(([id, past]) => [idHere(id), past]),
    // The article of the feed has the same title, and the lists show that one.
    originals: snapshot.originals
      ?.filter(([id]) => isOpen(id))
      .flatMap(([id, ...choice]) =>
        (isTwice(id) ? [idHere(id), id] : [idHere(id)]).map((one) => [one, ...choice]),
      ),
    aiTexts: translate(snapshot.aiTexts),
  }
}

/** Which articles of a snapshot are here only for others, because the person follows their feed neither here nor there. */
async function closedTo(db: Db, userId: string, snapshot: Snapshot): Promise<Set<string>> {
  const feeds = JSON.stringify(snapshot.feeds.map(({ url }) => feedId(url)))
  const found = await Promise.all(
    articlesOf(snapshot).map((articles) =>
      db.all<{ id: string }>(
        `SELECT a.id FROM articles a WHERE a.id IN (SELECT value FROM json_each(?))
          AND a.feed_id NOT IN (SELECT value FROM json_each(?)) AND NOT ${isReachable}`,
        [articles, feeds, userId, userId],
      ),
    ),
  )
  return new Set(found.flat().map(({ id }) => id))
}

/** A feed nobody can subscribe to, because no command takes such an address. It holds one person's bookmarks until the real feed brings those articles. */
export const privateFeed = (url: string, userId: string) => `${url}#only-${userId}`

/** Cloudflare takes 2 MB for one value. */
export const idsAtOnce = 20_000

/** The ids of all articles that a snapshot says something about, as JSON. */
export const articlesOf = ({
  marks,
  originals = [],
  bookmarks,
  versions = [],
  aiTexts,
}: Snapshot) =>
  chunk(
    [
      ...[...marks, ...originals].map(([id]) => id),
      ...[...bookmarks, ...versions, ...aiTexts].map(({ id }) => id),
    ],
    idsAtOnce,
  ).map((ids) => JSON.stringify(ids))
