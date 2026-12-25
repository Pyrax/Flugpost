import { z } from 'zod'
import { asideChanges } from '../aside.ts'
import { type Context, command, UserError } from '../context.ts'
import { first, type Statement } from '../db.ts'
import { discover, type FeedCandidate } from '../feed/discover.ts'
import { applyMutes } from '../muting.ts'

/** Feeds that an administrator assigned are not the person's to remove. */
export async function assertOwn({ db, userId }: Context, id: string): Promise<void> {
  const row = await first<{ name: string }>(
    db,
    'SELECT g.name FROM subscriptions s JOIN groups g ON g.id = s.group_id WHERE s.user_id = ? AND s.feed_id = ?',
    [userId, id],
  )
  if (row)
    throw new UserError(
      `This feed comes from the group ${row.name}. An administrator can remove it.`,
    )
}

interface Place {
  isFollowed?: boolean
  isAside?: boolean
}

/** With an empty place, the feed is removed. */
export const placing = (
  { userId, now }: Context,
  id: string,
  { isFollowed = false, isAside = false }: Place,
): Statement => ({
  sql: `UPDATE subscriptions SET deleted = ?, ${asideChanges[`${isAside}`]}, updated_at = ?
    WHERE user_id = ? AND feed_id = ?`,
  params: [Number(!isFollowed), now(), now(), userId, id],
})

async function place(context: Context, id: string, where: Place) {
  const { db, changed } = context
  await db.batch([placing(context, id, where)])
  // The rules may have changed while it was away.
  if (where.isFollowed) await applyMutes(context)
  changed('feeds', 'articles', 'lists')
}

export const remove = command({
  summary: 'Unsubscribe from a feed. Bookmarks and notes from it are kept.',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  check: (context, { id }) => assertOwn(context, id),
  async run(context, { id }) {
    await assertOwn(context, id)
    await place(context, id, {})
  },
})

export const setAside = command({
  summary:
    'Set a feed aside that no longer works. It is not visited or listed until it is brought back with feeds.restore, and keeps its articles, folder and options.',
  effect: 'write',
  input: z.object({ id: z.string() }),
  check: (context, { id }) => assertOwn(context, id),
  async run(context, { id }) {
    await assertOwn(context, id)
    await place(context, id, { isAside: true })
  },
})

export const restore = command({
  summary: 'Bring back a feed that was set aside, or undo unsubscribing from it',
  effect: 'write',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId } = context
    const known = 'SELECT 1 AS yes FROM subscriptions WHERE user_id = ? AND feed_id = ?'
    // Such as by a link from someone else on this server.
    if (!(await first(db, known, [userId, id])))
      throw new UserError('You have not followed this feed before. Add it by its address.', 404)
    await db.run('UPDATE feeds SET next_fetch_at = 0 WHERE id = ? AND error IS NOT NULL', [id])
    await place(context, id, { isFollowed: true })
  },
})

export const trace = command({
  summary:
    'Look where a feed that no longer works is now: tries its address again, then looks at its website',
  effect: 'read',
  input: z.object({ id: z.string() }),
  async run({ db, http, userId }, { id }): Promise<{ works: boolean; feeds: FeedCandidate[] }> {
    const feed = await first<{ url: string; siteUrl: string | null }>(
      db,
      `SELECT f.url, f.site_url AS siteUrl FROM feeds f JOIN subscriptions s ON s.feed_id = f.id
        WHERE s.user_id = ? AND f.id = ?`,
      [userId, id],
    )
    if (!feed) throw new UserError('This feed is not in your list.')
    for (const place of [feed.url, feed.siteUrl]) {
      const found = place ? await discover(place, http).catch(() => []) : []
      if (found.some(({ url }) => url === feed.url)) return { works: true, feeds: [] }
      // Whoever has the address now may put any page there. Only a real feed is worth a suggestion.
      const feeds = found.filter(({ isPage }) => !isPage)
      if (feeds.length > 0) return { works: false, feeds }
    }
    return { works: false, feeds: [] }
  },
})
