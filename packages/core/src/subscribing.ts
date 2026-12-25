import { type Context, UserError } from './context.ts'
import { chunk, marks, runAll, type Statement } from './db.ts'
import { completeUrl } from './feed/discover.ts'
import { isPage, pageMark } from './feed/page.ts'
import { feedId, hostOf } from './feed/parse.ts'
import { type Replacing, replacingKey } from './moving.ts'
import { applyMutes } from './muting.ts'
import { startAnew } from './prune.ts'
import { markOldRead } from './readers.ts'
import { writeValue } from './settings.ts'
import { addedTime } from './snapshot.ts'

export interface NewFeed {
  url: string
  title?: string
  /** What this person calls the feed, instead of its own title. */
  name?: string
  siteUrl?: string
  folderId?: string | null
  /** The feed in whose place it comes. */
  replaces?: string
}

export async function subscribe(context: Context, feed: NewFeed) {
  const url = completeUrl(feed.url)
  if (!url) throw new UserError('This is not a valid web address.')
  const [added] = await subscribeAll(context, [feed])
  const known = [...(await movedFeeds(context))].find(([, address]) => address === url)?.[0]
  return { id: added ?? known ?? feedId(url), isNew: added !== undefined }
}

/** Where those feeds of a person are now whose address has moved, by their ids. */
export async function movedFeeds({ db, userId }: Context): Promise<Map<string, string>> {
  const rows = await db.all<{ id: string; url: string; address: string }>(
    `SELECT f.id, f.url, f.fetch_url AS address FROM feeds f JOIN subscriptions s ON s.feed_id = f.id
      WHERE s.user_id = ? AND s.deleted = 0 AND f.fetch_url <> f.url`,
    [userId],
  )
  // The mark of a page gets lost on the way.
  return new Map(
    rows.map(({ id, url, address }) => [
      id,
      isPage(url) && !isPage(address) ? address + pageMark : address,
    ]),
  )
}

/** Follows many feeds in one go. Returns those that were not in the list yet, by their ids. */
export async function subscribeAll(context: Context, feeds: NewFeed[]): Promise<string[]> {
  const { db, userId, now } = context
  const wanted = new Map<string, NewFeed>()
  const moved = new Set((await movedFeeds(context)).values())
  for (const feed of feeds) {
    const url = completeUrl(feed.url)
    if (url && !moved.has(url)) wanted.set(feedId(url), { ...feed, url })
  }
  for (const ids of chunk([...wanted.keys()])) {
    const known = await db.all<{ id: string }>(
      `SELECT feed_id AS id FROM subscriptions WHERE user_id = ? AND deleted = 0 AND feed_id IN (${marks(ids.length)})`,
      [userId, ...ids],
    )
    for (const { id } of known) wanted.delete(id)
  }
  const time = now()
  const statements = [...wanted].flatMap(([id, feed]) => statementsFor(userId, id, feed, time))
  await runAll(db, statements)
  return [...wanted.keys()]
}

function statementsFor(userId: string, id: string, feed: NewFeed, time: number): Statement[] {
  const title = feed.title?.trim() || hostOf(feed.url)
  return [
    {
      sql: 'INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) VALUES (?, ?, ?, ?, ?)',
      params: [id, feed.url, feed.url, feed.siteUrl ?? null, title],
    },
    {
      // What happened before someone unsubscribed says nothing about it now.
      sql: `${startAnew} WHERE id = ? AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = ? AND s.deleted = 0)`,
      params: [id, id],
    },
    {
      // When it was followed before, this beats what it had then. But it is only a choice when that was one.
      sql: `INSERT INTO subscriptions (user_id, feed_id, folder_id, folder_changed_at, title, title_changed_at, added_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, feed_id) DO UPDATE SET folder_id = excluded.folder_id,
        folder_changed_at = iif(folder_changed_at < 1e12, folder_changed_at + 1, excluded.updated_at),
        title = excluded.title, title_changed_at = iif(title_changed_at < 1e12, title_changed_at + 1, excluded.updated_at),
        removed_at = iif(deleted, min(updated_at, excluded.added_at - 1), removed_at), added_at = excluded.added_at,
        updated_at = excluded.updated_at, deleted = 0`,
      params: [
        userId,
        id,
        feed.folderId ?? null,
        feed.folderId ? addedTime(time) : 0,
        feed.name ?? null,
        feed.name ? addedTime(time) : 0,
        time,
        time,
      ],
    },
    ...(feed.replaces
      ? [
          writeValue(
            userId,
            replacingKey,
            { from: feed.replaces, to: id } satisfies Replacing,
            time,
          ),
        ]
      : []),
  ]
}

/**
 * On a server, others may have followed a feed for long. What it brought them is not all new for this person, and their
 * filters have not seen it.
 */
export async function startCalmly(context: Context, ids: string[]): Promise<void> {
  for (const part of chunk(ids)) {
    const visited = await context.db.all<{ id: string }>(
      `SELECT id FROM feeds WHERE fetched_at IS NOT NULL AND id IN (${marks(part.length)})`,
      part,
    )
    for (const { id } of visited) await markOldRead(context, id, context.userId)
  }
  await applyMutes(context)
}
