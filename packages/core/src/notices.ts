import type { Context } from './context.ts'
import type { Db, Statement } from './db.ts'
import { newId } from './id.ts'
import { readSettings, readValue, type Settings, writeValue } from './settings.ts'

export type NoticeStatus = 'new' | 'seen' | 'held' | 'asking' | 'rejected'

interface NoticeInput {
  userId: string
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  articleId?: string
  ruleId?: string
  status: NoticeStatus
  now: number
}

export const noticeStatement = (notice: NoticeInput): Statement => ({
  sql: `INSERT INTO notices (id, user_id, kind, title, body, article_id, rule_id, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [
    newId(notice.now), notice.userId, notice.kind, notice.title, notice.body, notice.articleId ?? null,
    notice.ruleId ?? null, notice.status, notice.now,
  ],
})

/** Sends each reader at most one notification about new articles, no more often than they asked for. */
export async function deliverNews(system: Omit<Context, 'userId'>): Promise<void> {
  const users = await system.db.all<{ user_id: string }>('SELECT DISTINCT user_id FROM subscriptions WHERE deleted = 0')
  for (const { user_id } of users) await deliverTo(system.db, user_id, system.now(), () => system.changed('notices'))
}

async function deliverTo(db: Db, userId: string, now: number, changed: () => void) {
  const { notifications, timeZone } = await readSettings(db, userId)
  if (!notifications.enabled || isQuiet(notifications, timeZone, now)) return
  const last = (await readValue<number>(db, userId, 'news-sent')) ?? now - notifications.everyMinutes * 60_000
  if (now - last < notifications.everyMinutes * 60_000) return
  const articles = await db.all<{ title: string; excerpt: string; count: number }>(
    `SELECT a.title, a.excerpt, count(*) OVER () AS count FROM articles a
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      WHERE a.fetched_at > ? AND a.fetched_at > s.added_at + 60000 AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND ifnull(json_extract(s.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [userId, last],
  )
  const count = articles[0]?.count ?? 0
  if (count === 0) return
  const lines = articles.map((article) =>
    notifications.detail === 'summaries' ? `${article.title}\n${article.excerpt.slice(0, 140)}` : article.title,
  )
  await db.batch([
    noticeStatement({
      userId,
      kind: 'news',
      title: count === 1 ? '1 new article' : `${count} new articles`,
      body: notifications.detail === 'count' ? '' : lines.join('\n'),
      status: 'new',
      now,
    }),
    writeValue(userId, 'news-sent', now, now),
  ])
  changed()
}

export function isQuiet(notifications: Settings['notifications'], timeZone: string, now: number): boolean {
  if (!notifications.quiet || notifications.quietFrom === notifications.quietTo) return false
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone }).format(now)
  const { quietFrom, quietTo } = notifications
  return quietFrom < quietTo ? time >= quietFrom && time < quietTo : time >= quietFrom || time < quietTo
}
