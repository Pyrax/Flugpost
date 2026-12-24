import { readConnections } from './connectors/connections.ts'
import { excerpt as shorten } from './content/text.ts'
import type { Context } from './context.ts'
import { isMail, isNoMail } from './mail/privacy.ts'
import { noticeStatement } from './notices.ts'
import { lastTold } from './phone-push.ts'
import { isQuiet } from './quiet.ts'
import { readSettings, readValue, type Settings, writeValue } from './settings.ts'

interface Fresh {
  title: string
  excerpt: string
  outlet: string
  isAi: number
  feedId: string
  count: number
  /** When the first of those from a website came. */
  webSince: number | null
}

/** The newest three that came after `since`, and how many there are. Those from websites have a time of their own. */
const freshOf = ({ db, userId }: Context, since: number, webSince: number, now: number) =>
  db.all<Fresh>(
    `SELECT coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
      coalesce(s.title, f.title) AS outlet, t.title IS NOT NULL AS isAi, a.feed_id AS feedId, count(*) OVER () AS count,
      min(CASE WHEN ${isNoMail('a.feed_id')} THEN a.fetched_at END) OVER () AS webSince
      FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
      WHERE a.fetched_at > ? AND a.fetched_at <= ? AND (a.fetched_at > ? OR NOT ${isNoMail('a.feed_id')})
      AND a.fetched_at > s.added_at + 60000 AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND coalesce(json_extract(s.options, '$.notify'), json_extract(d.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [userId, userId, since, now, webSince],
  )

const hour = 3_600_000

/**
 * What a phone leaves to its server, see phone-push.ts. The server does not know the emails of the phone. And when it
 * has been silent for an hour longer than the person wants to wait, the phone tells about everything again.
 */
async function freshHere(
  context: Context,
  { notifications, timeZone }: Settings,
  { since, now }: { since: number; now: number },
): Promise<Fresh[]> {
  const told = await lastTold(context)
  if (told === undefined) return freshOf(context, since, since, now)
  const pause = notifications.everyMinutes * 60_000
  // After the night, the server gets its hour as well.
  if (!isQuiet(notifications, timeZone, now - hour)) {
    const all = await freshOf(context, since, Math.max(since, told + pause), now)
    const { webSince } = all[0] ?? {}
    if (!webSince || webSince <= now - hour) return all
  }
  return freshOf(context, since, now, now)
}

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews(context: Context): Promise<void> {
  const { db, userId, now: clock, changed } = context
  const now = clock()
  const settings = await readSettings(db, userId)
  const { notifications, timeZone } = settings
  const isForOthers = (await readConnections(context)).some(({ sends }) => sends.news)
  if (!(notifications.enabled || isForOthers) || isQuiet(notifications, timeZone, now)) return
  const pause = notifications.everyMinutes * 60_000
  const sent = (await readValue<number>(db, userId, 'news-sent')) ?? 0
  // A later time is from a clock that was ahead for a while.
  const last = sent === 0 || sent > now + pause ? now - pause : sent
  if (now - last < pause) return
  // A service that is connected here hears about everything.
  const articles = isForOthers
    ? await freshOf(context, last, last, now)
    : await freshHere(context, settings, { since: last, now })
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
