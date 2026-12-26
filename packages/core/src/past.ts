import type { Db } from './db.ts'
import { isMail } from './mail/privacy.ts'

const day = 86_400_000

interface Fresh {
  id: string
  publishedAt: number
}

/** The ids of articles for each person. */
type Ids = Map<string, Set<string>>

/** What a visit brings that is no news for someone. */
interface Past {
  /** Counts as read. */
  old: Ids
  /** No rule bookmarks it or rings for it. */
  silent: Ids
  /** Who has followed the feed again since the last visit, so that the older articles have to count as read as well. */
  returned: string[]
}

export async function pastOf(
  db: Db,
  feed: { id: string; fetched_at: number | null; isStart?: boolean },
  fresh: Fresh[],
  now: number,
): Promise<Past> {
  const last = feed.fetched_at ?? 0
  if (isMail(feed.id) || !last || fresh.length === 0)
    return { old: new Map(), silent: new Map(), returned: [] }
  const [old, between] = [
    await oldFor(db, feed.id, fresh, last, now, feed.isStart ? 7 : 90),
    await gapFor(db, feed.id, fresh, last),
  ]
  const silent = new Map(old)
  for (const [userId, ids] of between)
    silent.set(userId, new Set([...ids, ...(old.get(userId) ?? [])]))
  return { old, silent, returned: [...between.keys()] }
}

/**
 * What came before the last visit and is older than someone keeps articles was removed here. It comes back because they
 * keep articles for longer from now on, or because the website gave it another id. `most` is after how many days nothing
 * counts as new any more, also when they keep it for longer.
 */
async function oldFor(
  db: Db,
  id: string,
  fresh: Fresh[],
  last: number,
  now: number,
  most: number,
): Promise<Ids> {
  const old = fresh.filter(({ publishedAt }) => publishedAt < Math.min(last, now - 7 * day))
  if (old.length === 0) return new Map()
  const readers = await db.all<{ userId: string; days: number }>(
    `SELECT s.user_id AS userId, ifnull(x.value, 90) + 0 AS days FROM subscriptions s
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'keepDays' WHERE s.feed_id = ? AND s.deleted = 0`,
    [id],
  )
  return new Map(
    readers.map(({ userId, days }) => {
      const since = now - Math.min(most, days || most) * day
      return [userId, idsOf(old.filter(({ publishedAt }) => publishedAt < since))]
    }),
  )
}

/** What was published after someone removed the feed and before they followed it again, on another device. */
async function gapFor(db: Db, id: string, fresh: Fresh[], last: number): Promise<Ids> {
  const people = await db.all<{ userId: string; removedAt: number; addedAt: number }>(
    `SELECT user_id AS userId, removed_at AS removedAt, added_at AS addedAt FROM subscriptions
      WHERE feed_id = ? AND deleted = 0 AND removed_at > 0 AND added_at > max(removed_at, ?)`,
    [id, last],
  )
  return new Map(
    people.map(({ userId, removedAt, addedAt }) => {
      // The last visit would have brought what is older, unless the feed got it late.
      const from = Math.max(removedAt, last)
      const isBetween = ({ publishedAt }: Fresh) => publishedAt > from && publishedAt < addedAt
      return [userId, idsOf(fresh.filter(isBetween))]
    }),
  )
}

const idsOf = (articles: Fresh[]) => new Set(articles.map(({ id }) => id))
