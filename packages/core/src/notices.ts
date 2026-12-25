import { readConnections } from './connectors/connections.ts'
import { excerpt as shorten } from './content/text.ts'
import { type Context, type PushSubscription, UserError } from './context.ts'
import { first, type Statement } from './db.ts'
import { newId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { isQuiet } from './quiet.ts'
import { readSettings, readValue, saveValue, writeValue } from './settings.ts'

/** held: over the maximum of the day. unsure: the AI had no clear answer. Both are listed, and nobody is told. */
export type NoticeStatus = 'new' | 'seen' | 'held' | 'unsure' | 'asking' | 'rejected'

interface NoticeInput {
  userId: string
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  /** The feeds of the emails that it names, and what it says without them, see `saysOutside`. */
  mails?: string[]
  outside?: string
  articleId?: string
  summaryId?: string
  ruleId?: string
  status: NoticeStatus
  now: number
}

export const noticeStatement = (notice: NoticeInput): Statement => ({
  sql: `INSERT INTO notices (id, user_id, kind, title, body, mails, outside, article_id, summary_id, rule_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [
    newId(notice.now),
    notice.userId,
    notice.kind,
    notice.title,
    notice.body,
    notice.mails?.length ? JSON.stringify(notice.mails) : null,
    notice.outside ?? null,
    notice.articleId ?? null,
    notice.summaryId ?? null,
    notice.ruleId ?? null,
    notice.status,
    notice.now,
  ],
})

/**
 * What was in a feed when this person or this device came to it is its past. The device can come later: after a sync,
 * from a backup, or when there was no connection.
 */
export const isNews = 'a.fetched_at > max(s.added_at, ifnull(f.first_at, 0)) + 60000'

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews(context: Context): Promise<void> {
  const { db, userId, now: clock, changed } = context
  const now = clock()
  const { notifications, timeZone } = await readSettings(db, userId)
  const isWanted =
    notifications.enabled || (await readConnections(context)).some(({ sends }) => sends.news)
  if (!isWanted) {
    await db.run(
      "UPDATE settings SET value = 'null' WHERE user_id = ? AND key = 'news-sent' AND value <> 'null'",
      [userId],
    )
    return
  }
  const sent = await readValue<number | null>(db, userId, 'news-sent')
  // They were off until now. What came in the meantime is not told afterwards.
  if (!sent) {
    const [top] = await db.all<{ n: number }>('SELECT ifnull(max(n), 0) AS n FROM articles')
    await db.batch([
      writeValue(userId, 'news-sent', now, now),
      writeValue(userId, 'device:news-seen', top?.n, now),
    ])
    return
  }
  if (isQuiet(notifications, timeZone, now)) return
  const pause = notifications.everyMinutes * 60_000
  // A later time is from a clock that was ahead for a while.
  const last = sent > now + pause ? now - pause : sent
  if (now - last < pause) return
  const seen = await readValue<number>(db, userId, 'device:news-seen')
  const articles = await db.all<{
    title: string
    excerpt: string
    outlet: string
    isAi: number
    feedId: string
    count: number
    newest: number
  }>(
    // One that was still being stored the last time has an earlier time, but a higher number.
    `SELECT coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
      coalesce(s.title, f.title) AS outlet, t.title IS NOT NULL AS isAi, a.feed_id AS feedId, count(*) OVER () AS count,
      (SELECT max(n) FROM articles) AS newest
      FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
      WHERE a.fetched_at > ? AND (a.fetched_at > ? OR a.n > ?) AND a.fetched_at <= ? AND ${isNews} AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND coalesce(json_extract(s.options, '$.notify'), json_extract(d.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [userId, userId, last - 60 * 60_000, last, seen ?? Number.MAX_SAFE_INTEGER, now],
  )
  const count = articles[0]?.count ?? 0
  if (count === 0) return
  const tell = (isOutside: boolean) => {
    if (notifications.detail === 'count') return ''
    const lines = articles.map(({ title, excerpt, outlet, isAi, feedId }) =>
      isOutside && isMail(feedId)
        ? 'A private email'
        : [
            `${title} (${outlet}${isAi ? ', AI title' : ''})`,
            notifications.detail === 'summaries' && shorten(excerpt, 140),
          ]
            .filter(Boolean)
            .join('\n'),
    )
    if (count > lines.length) lines.push(`and ${count - lines.length} more`)
    return lines.join('\n')
  }
  const mails = [...new Set(articles.map(({ feedId }) => feedId).filter(isMail))]
  await db.batch([
    noticeStatement({
      userId,
      kind: 'news',
      title: count === 1 ? '1 new article' : `${count} new articles`,
      body: tell(false),
      mails,
      outside: mails.length > 0 ? tell(true) : undefined,
      status: 'new',
      now,
    }),
    writeValue(userId, 'news-sent', now, now),
    writeValue(userId, 'device:news-seen', articles[0]?.newest, now),
  ])
  changed('notices')
}

const pushKey = 'secret:push'

export const readPushSubscriptions = async (context: Context) =>
  (await readValue<PushSubscription[]>(context.db, context.userId, pushKey)) ?? []

export const savePushSubscriptions = (context: Context, list: PushSubscription[]) =>
  saveValue(context, pushKey, list)

/** Shows a notice in every browser and phone where the person allowed it, even while Flugpost is closed. */
export async function pushOut(context: Context, id: string): Promise<void> {
  const { db, userId, host } = context
  const notice = await first<{
    title: string
    body: string
    articleId: string | null
    summaryId: string | null
  }>(
    db,
    'SELECT title, body, article_id AS articleId, summary_id AS summaryId FROM notices WHERE user_id = ? AND id = ?',
    [userId, id],
  )
  const subscriptions = await readPushSubscriptions(context)
  if (!notice || !host.sendPush || subscriptions.length === 0) return
  const payload = JSON.stringify({ ...notice, body: notice.body.slice(0, 300) })
  const gone = new Set<string>()
  const results = await Promise.allSettled(
    subscriptions.map(async (subscription) => {
      const isThere = await host.sendPush?.(subscription, payload)
      if (!isThere) gone.add(subscription.endpoint)
      return isThere
    }),
  )
  if (gone.size > 0)
    await savePushSubscriptions(
      context,
      (await readPushSubscriptions(context)).filter(({ endpoint }) => !gone.has(endpoint)),
    )
  // One browser that got it is enough. Trying again would show it twice there.
  const hasArrived = results.some((result) => result.status === 'fulfilled' && result.value)
  if (!hasArrived && results.some(({ status }) => status === 'rejected'))
    throw new UserError('No browser could be reached for a notification.')
}
