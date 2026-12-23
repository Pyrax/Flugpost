import { marked } from 'marked'
import type { Context, PushSubscription } from './context.ts'
import type { Statement } from './db.ts'
import { newId } from './id.ts'
import { readSettings, readValue, type Settings, writeValue } from './settings.ts'
import { getSummary } from './summaries.ts'

export type NoticeStatus = 'new' | 'seen' | 'held' | 'asking' | 'rejected'

interface NoticeInput {
  userId: string
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  articleId?: string
  summaryId?: string
  ruleId?: string
  status: NoticeStatus
  now: number
}

export const noticeStatement = (notice: NoticeInput): Statement => ({
  sql: `INSERT INTO notices (id, user_id, kind, title, body, article_id, summary_id, rule_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [
    newId(notice.now),
    notice.userId,
    notice.kind,
    notice.title,
    notice.body,
    notice.articleId ?? null,
    notice.summaryId ?? null,
    notice.ruleId ?? null,
    notice.status,
    notice.now,
  ],
})

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews({ db, userId, now: clock, changed }: Context): Promise<void> {
  const now = clock()
  const { notifications, timeZone } = await readSettings(db, userId)
  if (!notifications.enabled || isQuiet(notifications, timeZone, now)) return
  const last =
    (await readValue<number>(db, userId, 'news-sent')) ?? now - notifications.everyMinutes * 60_000
  if (now - last < notifications.everyMinutes * 60_000) return
  const articles = await db.all<{ title: string; excerpt: string; count: number }>(
    `SELECT coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt, count(*) OVER () AS count
      FROM articles a LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
      WHERE a.fetched_at > ? AND a.fetched_at > s.added_at + 60000 AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND coalesce(json_extract(s.options, '$.notify'), json_extract(d.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [userId, userId, last],
  )
  const count = articles[0]?.count ?? 0
  if (count === 0) return
  const lines = articles.map((article) =>
    notifications.detail === 'summaries'
      ? `${article.title}\n${article.excerpt.slice(0, 140)}`
      : article.title,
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
  changed('notices')
}

export function isQuiet(
  notifications: Settings['notifications'],
  timeZone: string,
  now: number,
): boolean {
  if (!notifications.quiet || notifications.quietFrom === notifications.quietTo) return false
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(now)
  const { quietFrom, quietTo } = notifications
  return quietFrom < quietTo
    ? time >= quietFrom && time < quietTo
    : time >= quietFrom || time < quietTo
}

const pushKey = 'secret:push'

export const readPushSubscriptions = async (context: Context) =>
  (await readValue<PushSubscription[]>(context.db, context.userId, pushKey)) ?? []

export async function savePushSubscriptions(
  context: Context,
  list: PushSubscription[],
): Promise<void> {
  const { sql, params } = writeValue(context.userId, pushKey, list, context.now())
  await context.db.run(sql, params)
}

interface Outgoing {
  id: string
  kind: NoticeInput['kind']
  title: string
  body: string
  articleId: string | null
  summaryId: string | null
  url: string | null
}

/** Sends new notices by push, e-mail and ntfy. Open apps show them on their own. */
export async function sendNotices(context: Context): Promise<void> {
  const { db, userId, host, http, now } = context
  const { notifications } = await readSettings(db, userId)
  const { channels, email, ntfy } = notifications
  const outside = channels.filter((channel) => channel !== 'app')
  if (!notifications.enabled || outside.length === 0) return
  const notices = await db.all<Outgoing>(
    `SELECT n.id, n.kind, n.title, n.body, n.article_id AS articleId, n.summary_id AS summaryId, a.url FROM notices n
      LEFT JOIN articles a ON a.id = n.article_id
      WHERE n.user_id = ? AND n.status = 'new' AND n.sent = 0 AND n.created_at > ? ORDER BY n.created_at LIMIT 20`,
    [userId, now() - 86_400_000],
  )
  if (notices.length === 0) return
  // Marked first: a notice that is lost is better than one that arrives every minute.
  await db.batch(
    notices.map(({ id }) => ({ sql: 'UPDATE notices SET sent = 1 WHERE id = ?', params: [id] })),
  )
  const subscriptions =
    channels.includes('push') && host.sendPush ? await readPushSubscriptions(context) : []
  const gone = new Set<string>()
  for (const notice of notices) {
    const jobs: Promise<unknown>[] = []
    for (const subscription of subscriptions) {
      const payload = JSON.stringify({
        title: notice.title,
        body: notice.body.slice(0, 300),
        articleId: notice.articleId,
        summaryId: notice.summaryId,
      })
      jobs.push(
        host
          .sendPush?.(subscription, payload)
          .then((alive) => alive || gone.add(subscription.endpoint)) ?? Promise.resolve(),
      )
    }
    if (channels.includes('email') && email && host.sendMail)
      jobs.push(mailFor(context, notice).then((mail) => host.sendMail?.(email, mail)))
    if (channels.includes('ntfy') && ntfy) {
      const { origin, pathname } = new URL(ntfy)
      jobs.push(
        http(origin, {
          method: 'POST',
          own: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: pathname.split('/').filter(Boolean).at(-1),
            title: notice.title,
            message: notice.body || notice.title,
            ...(notice.url ? { click: notice.url } : {}),
            priority: notice.kind === 'alert' ? 4 : 3,
          }),
        }),
      )
    }
    await Promise.allSettled(jobs)
  }
  if (gone.size > 0)
    await savePushSubscriptions(
      context,
      subscriptions.filter(({ endpoint }) => !gone.has(endpoint)),
    )
}

async function mailFor(context: Context, notice: Outgoing) {
  const summary = notice.summaryId
    ? await getSummary(context, notice.summaryId).catch(() => undefined)
    : undefined
  const escapeHtml = (text: string) =>
    text.replace(
      /[&<>"]/g,
      (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign] ?? sign,
    )
  if (!summary) {
    const text = [notice.body, notice.url].filter(Boolean).join('\n\n')
    const html = `<p>${escapeHtml(notice.body).replace(/\n/g, '<br>')}</p>${notice.url ? `<p><a href="${escapeHtml(notice.url)}">Read the article</a></p>` : ''}`
    return { subject: notice.title, text, html }
  }
  const sources = summary.sources.map(
    ({ title, outlet, url }) =>
      `<li>${url ? `<a href="${escapeHtml(url)}">${escapeHtml(title)}</a>` : escapeHtml(title)}, ${escapeHtml(outlet)}</li>`,
  )
  return {
    subject: `${summary.title}: your summary`,
    text: `${summary.content}\n\n${summary.sources.map(({ title, url }, index) => `[${index + 1}] ${title} ${url ?? ''}`).join('\n')}`,
    html: `${marked.parse(escapeHtml(summary.content), { async: false })}<h2>Sources</h2><ol>${sources.join('')}</ol>`,
  }
}
