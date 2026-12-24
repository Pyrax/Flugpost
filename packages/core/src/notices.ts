import { readConnections } from './connectors/connections.ts'
import { excerpt as shorten } from './content/text.ts'
import type { Context } from './context.ts'
import type { Statement } from './db.ts'
import { newId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { isQuiet } from './quiet.ts'
import { readSettings, readValue, writeValue } from './settings.ts'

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

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews(context: Context): Promise<void> {
  const { db, userId, now: clock, changed } = context
  const now = clock()
  const { notifications, timeZone } = await readSettings(db, userId)
  const isWanted =
    notifications.enabled || (await readConnections(context)).some(({ sends }) => sends.news)
  if (!isWanted || isQuiet(notifications, timeZone, now)) return
  const pause = notifications.everyMinutes * 60_000
  const sent = (await readValue<number>(db, userId, 'news-sent')) ?? 0
  // A later time is from a clock that was ahead for a while.
  const last = sent === 0 || sent > now + pause ? now - pause : sent
  if (now - last < pause) return
  const articles = await db.all<{
    title: string
    excerpt: string
    outlet: string
    isAi: number
    feedId: string
    count: number
  }>(
    `SELECT coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
      coalesce(s.title, f.title) AS outlet, t.title IS NOT NULL AS isAi, a.feed_id AS feedId, count(*) OVER () AS count
      FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
      WHERE a.fetched_at > ? AND a.fetched_at <= ? AND a.fetched_at > s.added_at + 60000 AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND coalesce(json_extract(s.options, '$.notify'), json_extract(d.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [userId, userId, last, now],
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
  ])
  changed('notices')
}
