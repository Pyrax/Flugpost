import type { System } from './context.ts'
import type { Db, Statement } from './db.ts'
import { shortTitle } from './feed/parse.ts'
import { sentDays } from './snapshot.ts'

const day = 24 * 60 * 60_000

export interface Reader {
  user_id: string
  title: string | null
  minutes: string | null
}

export const readersOf = (db: Db, id: string) =>
  db.all<Reader>(
    `SELECT s.user_id, s.title, x.value AS minutes FROM subscriptions s
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'refreshMinutes' WHERE s.feed_id = ? AND s.deleted = 0`,
    [id],
  )

/** Whether nobody else reads what one person says about a feed or an article. A device has no accounts at all. */
export async function isAlone(db: Db): Promise<boolean> {
  const [people] = await db.all<{ count: number }>('SELECT count(*) AS count FROM users')
  return (people?.count ?? 0) < 2
}

/** Someone can only mark what one of their feeds brought, or what they kept. It takes the person twice. */
export const isReachable = `(EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = ? AND s.feed_id = a.feed_id)
  OR EXISTS (SELECT 1 FROM marks k WHERE k.user_id = ? AND k.article_id = a.id))`

/** Another reader exports the title of a feed also when nobody gave it a name. */
export const forgetOldNames = (readers: Reader[], id: string, title: string): Statement[] =>
  readers
    .filter((reader) => reader.title !== null && shortTitle(reader.title) === title)
    .map(({ user_id }) => ({
      sql: 'UPDATE subscriptions SET title = NULL, title_changed_at = title_changed_at + 1 WHERE feed_id = ? AND user_id = ?',
      params: [id, user_id],
    }))

/** SQL for what counts as read without anyone reading it, unless there is a mark that says more than which title to show. */
export const unlessMarked = `ON CONFLICT (user_id, article_id) DO UPDATE SET read = 1 WHERE marks.original_changed_at > 0
  AND marks.updated_at = 0 AND marks.bookmarked_at IS NULL AND marks.note IS NULL`

/**
 * A new feed should not start with hundreds of unread articles: only the last week, and at least five, stay unread. One
 * that came from another device was new when it was added there. The person did not read any of them, so such a mark has
 * no time and never counts on another device.
 */
export const oldRead = (now: number, id: string, userId?: string, days = 7): Statement => ({
  sql: `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT s.user_id, a.id, 1, 0 FROM
      (SELECT id, published_at, row_number() OVER (ORDER BY published_at DESC) AS place FROM articles WHERE feed_id = ?) a
      JOIN subscriptions s ON s.feed_id = ? AND s.deleted = 0 ${userId ? 'AND s.user_id = ?' : ''}
      WHERE a.place > 5 AND a.published_at < min(?, max(s.added_at, ?) - ?) ${unlessMarked}`,
  params: [
    id,
    id,
    ...(userId ? [userId] : []),
    now,
    // Without dates, the time of this visit counts.
    days === 0 ? now : now - (sentDays - days) * day,
    days * day,
  ],
})

export const markOldRead = ({ db, now }: System, id: string, userId: string): Promise<void> =>
  db.batch([oldRead(now(), id, userId)])
