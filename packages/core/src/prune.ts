import { forgetRemoved, hasUsers } from './accounts.ts'
import { staleDrafts } from './ai/draft.ts'
import { isKept } from './aside.ts'
import { connectionsKey } from './connectors/connections.ts'
import type { System } from './context.ts'
import { countAll } from './counts.ts'
import { chunk, type Db, marks, type Statement } from './db.ts'
import { forgetAhead } from './newsfiles/forget.ts'
import { lookKey } from './settings.ts'
import { traceDays } from './snapshot.ts'

const day = 86_400_000

/** Days that whoever keeps articles the longest wants them for. */
export async function longestKeep(db: Db): Promise<number> {
  // Every minute with news asks this. With 0 days, articles stay for ever.
  const [row] = await db.all<{ days: number | null }>(
    `SELECT max(iif(value + 0 = 0, 36500, value + 0)) AS days FROM settings x WHERE key = 'keepDays'
      AND EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = x.user_id AND s.deleted = 0)`,
  )
  return Math.max(90, row?.days ?? 0)
}

/** The next visit reads the file again, also when it is the same. Only the version of the parser stays, see parse.ts. */
export const readAgain = "print = substr(print, 1, instr(print, ':'))"

/** Forgets the visits to a feed, so that the next one is the first again. */
export const forgetVisits = `UPDATE feeds SET fetched_at = NULL, next_fetch_at = 0, failures = 0, error = NULL,
  etag = NULL, last_modified = NULL, ${readAgain}, listed = NULL`

/** Also forgets where its website has sent it. */
export const startAnew = `${forgetVisits}, fetch_url = url`

/** Removes articles and what the search knows about them. */
export function removals(ids: string[]): Statement[] {
  const list = marks(ids.length)
  return [
    {
      sql: `DELETE FROM articles_fts WHERE rowid IN (SELECT rowid FROM articles WHERE id IN (${list}))`,
      params: ids,
    },
    { sql: `DELETE FROM articles WHERE id IN (${list})`, params: ids },
  ]
}

/**
 * Removes articles that everyone has kept as long as they wanted, read or unread, and feeds that nobody follows or has set aside.
 * Bookmarks, notes and the newest articles of every feed stay, and so does what someone may still have on the screen.
 * With `most`, read articles stay for so many days at most, whatever people wanted.
 */
export async function prune(system: System, most?: number): Promise<void> {
  const { db, now } = system
  const time = now()
  if (await hasUsers(system)) await db.batch(forgetRemoved)
  const wanted = `(ifnull(x.value, 90) + 0)`
  const keep = most ? `iif(${wanted} = 0, ${most}, min(${wanted}, ${most}))` : wanted
  const keepUnread = `(ifnull(y.value, 365) + 0)`
  const isWanted = `(${isKept('s')} OR s.updated_at > ? - ${day})`
  // An old article that was read yesterday, or marked as unread for later, is kept as long as a new one. The time of a
  // mark says when that was.
  const readAt = 'ifnull(m.updated_at, 0)'
  // Most articles are too new for anyone to lose them. The index knows that without reading the articles, which takes a
  // phone seconds.
  const [shortest] = await db.all<{ days: number }>(
    `SELECT min(iif(${keep} = 0, 36500, ${keep})) AS days FROM (SELECT DISTINCT user_id FROM subscriptions) s
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'keepDays'`,
  )
  const old = `SELECT a.n, a.id, a.published_at AS publishedAt, EXISTS
      (SELECT 1 FROM subscriptions s WHERE s.feed_id = a.feed_id AND ${isKept('s')}) AS isFollowed
    FROM articles a INDEXED BY articles_by_feed
    WHERE a.n > ? AND (a.published_at <= ? OR a.feed_id NOT IN (SELECT s.feed_id FROM subscriptions s WHERE ${isWanted}))
    AND NOT EXISTS
      (SELECT 1 FROM marks m WHERE m.article_id = a.id AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL
        OR max(${readAt}, m.bookmark_changed_at, m.note_changed_at) > ? - ${day}))
    AND NOT EXISTS (SELECT 1 FROM subscriptions s
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'keepDays'
      LEFT JOIN settings y ON y.user_id = s.user_id AND y.key = 'keepUnreadDays'
      WHERE s.feed_id = a.feed_id AND ${isWanted} AND (${keep} = 0 OR max(a.published_at, ${readAt}) >
        ? - ${day} * CASE WHEN ifnull(m.read, 0) = 1 OR ifnull(m.muted, 0) = 1 THEN ${keep}
          WHEN ${keepUnread} = 0 THEN 36500 ELSE max(${keepUnread}, ${keep}) END
        OR a.published_at >= ifnull((SELECT b.published_at FROM articles b WHERE b.feed_id = a.feed_id
          ORDER BY b.published_at DESC LIMIT 1 OFFSET 9), 0)))
    ORDER BY a.n LIMIT 500`
  type Old = { n: number; id: string; publishedAt: number; isFollowed: number }
  let last = 0
  let rows: Old[]
  do {
    rows = await db.all<Old>(old, [
      ...[last, time - (shortest?.days ?? 0) * day],
      ...[time, time, time, time],
    ])
    for (const part of chunk(rows, 30)) {
      const ids = part.map(({ id }) => id)
      const list = marks(ids.length)
      const followed = part.filter(({ isFollowed }) => isFollowed)
      await db.batch([
        ...followed.map(({ id, publishedAt }) => ({
          sql: 'INSERT OR IGNORE INTO gone (id, published_at) VALUES (?, ?)',
          params: [id, publishedAt],
        })),
        // The next visit has to look which of them the file still has.
        {
          sql: `UPDATE feeds SET ${readAgain} WHERE id IN (SELECT feed_id FROM articles WHERE id IN (${list}))`,
          params: ids,
        },
        ...removals(ids),
      ])
    }
    last = rows.at(-1)?.n ?? last
  } while (rows.length === 500)
  await db.run('DELETE FROM gone WHERE published_at < ?', [time - (await longestKeep(db)) * day])
  await db.batch([
    {
      sql: `DELETE FROM feeds WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.feed_id = feeds.id)
        AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = feeds.id
          AND (${isKept('s')} OR s.updated_at > ?))
        AND NOT EXISTS (SELECT 1 FROM group_feeds g WHERE g.feed_id = feeds.id)`,
      // Without a trace of the removal, a device that was away for long would bring the feed back.
      params: [now() - traceDays * day],
    },
    // Its articles are gone, so for someone who follows it again it is a new feed.
    {
      sql: `${startAnew} WHERE fetched_at IS NOT NULL AND NOT EXISTS
        (SELECT 1 FROM subscriptions s WHERE s.feed_id = feeds.id AND (${isKept('s')} OR s.updated_at > ?))`,
      params: [now() - day],
    },
    // Another device may have sent them before the feed brings the article here.
    {
      sql: `DELETE FROM ai_texts WHERE created_at < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = ai_texts.article_id)`,
      params: [now() - 14 * day],
    },
    // The app was closed before their email was stored. As long as someone follows the feed, it may be on its way.
    {
      sql: `DELETE FROM mail_pictures WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = article_id)
        AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.deleted = 0 AND article_id LIKE s.feed_id || '-%')`,
    },
    {
      sql: `DELETE FROM versions WHERE at < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = versions.article_id)`,
      params: [now() - 30 * day],
    },
    // When the article comes back, a browser needs its whole text again, see newsfiles/lacking.ts.
    {
      sql: `UPDATE shared_texts SET done = 0 WHERE done = 1 AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = article_id)`,
    },
    // From a clock that was wrong for a moment. Otherwise these articles would count as edited since they were read.
    ...[
      ['articles', 'edited_at'],
      ['marks', 'edited_at'],
      ['marks', 'here_at'],
      ['marks', 'text_at'],
      ['versions', 'at'],
      ['versions', 'back_at'],
    ].map(([table, column]) => ({
      sql: `UPDATE ${table} SET ${column} = ? WHERE ${column} > ?`,
      params: [time, time],
    })),
    {
      sql: "DELETE FROM summaries WHERE created_at < CASE WHEN kind = 'visit' THEN ? WHEN deleted = 1 THEN ? END",
      params: [now() - 30 * day, now() - traceDays * day],
    },
    { sql: 'DELETE FROM notices WHERE created_at < ?', params: [now() - 60 * day] },
    staleDrafts(now()),
    // The look of a browser that is signed out.
    {
      sql: `DELETE FROM settings WHERE key LIKE '${lookKey}:%' AND NOT EXISTS (SELECT 1 FROM sessions s
        WHERE '${lookKey}:' || s.id = settings.key AND (s.expires_at IS NULL OR s.expires_at > ?))`,
      params: [time],
    },
    // Folders keep theirs, so that a file is never written over by another one. A connected service keeps what it got of
    // the bookmarks and notes there are. Otherwise the next note would add the article a second time.
    {
      sql: `DELETE FROM deliveries AS d WHERE target NOT LIKE 'folder:%' AND ifnull(sent_at, retry_at) < ? AND NOT (
        version IS NOT NULL AND EXISTS (SELECT 1 FROM marks m WHERE m.user_id = d.user_id AND m.article_id = d.item_id
          AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL))
        AND EXISTS (SELECT 1 FROM settings x, json_each(x.value) c WHERE x.user_id = d.user_id AND x.key = '${connectionsKey}'
          AND c.value ->> 'id' = d.target))`,
      params: [now() - 60 * day],
    },
    {
      sql: `DELETE FROM marks WHERE bookmarked_at IS NULL AND note IS NULL AND updated_at < ?
        AND max(bookmark_changed_at, note_changed_at, original_changed_at) < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = marks.article_id)`,
      params: [now() - 180 * day, now() - traceDays * day],
    },
    ...countAll.map((sql) => ({ sql })),
  ])
  await forgetAhead(system)
}
