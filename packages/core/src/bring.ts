import { syncNow } from './connecting.ts'
import { type Context, UserError } from './context.ts'
import { first } from './db.ts'
import { refreshFeed } from './refresh.ts'
import type { FeedRow } from './visits.ts'

const later = (what: string) =>
  new UserError(`${what} has not arrived on this phone yet. Try it again in a moment.`, 404)

/** Fetches what a message of the server is about, because this phone may not have it yet. */
export async function bring(
  context: Context,
  { feedId, articleId, summaryId }: { feedId?: string; articleId?: string; summaryId?: string },
): Promise<void> {
  const { db, userId } = context
  if (summaryId) {
    const isHere = () =>
      first(db, 'SELECT 1 AS yes FROM summaries WHERE user_id = ? AND id = ? AND deleted = 0', [
        userId,
        summaryId,
      ])
    if (await isHere()) return
    const { error } = await syncNow(context)
    if (!(await isHere())) throw error ? new UserError(error) : later('This summary')
  }
  if (!articleId) return
  const isHere = () => first(db, 'SELECT 1 AS yes FROM articles WHERE id = ?', [articleId])
  if (await isHere()) return
  const feed = () =>
    first<FeedRow>(
      db,
      `SELECT f.* FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
        WHERE f.id = ?`,
      [userId, feedId ?? ''],
    )
  const known = await feed()
  // It was added on another device a moment ago.
  if (!known) await syncNow(context)
  const found = known ?? (await feed())
  if (found) await refreshFeed(context, found)
  if (!(await isHere())) throw later('This article')
}
