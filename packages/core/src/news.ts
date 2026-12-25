import { readConnections } from './connectors/connections.ts'
import { excerpt as shorten } from './content/text.ts'
import type { Context } from './context.ts'
import type { Statement } from './db.ts'
import { isMail, isNoMail } from './mail/privacy.ts'
import { noticeStatement } from './notices.ts'
import { newsFromServer } from './phone-push.ts'
import { isQuiet } from './quiet.ts'
import { readSettings, readValue, type Settings, writeValue } from './settings.ts'

interface Fresh {
  title: string
  excerpt: string
  outlet: string
  isAi: number
  feedId: string
  count: number
  newest: number
  /** Whether any of them is from a website, and no email. */
  hasWeb: number
}

/** What came since the last message of this device. */
interface Span {
  last: number
  seen: number
  now: number
}

/** Which articles of websites count, when those since the last message are not the right ones. */
interface Web {
  after: number
  sql: string
  params: number[]
}

const minute = 60_000
const hour = 60 * minute

// One that was still being stored the last time has an earlier time, but a higher number.
const isNew = '(a.fetched_at > ? OR (a.n > ? AND a.fetched_at > ?))'
const newSince = ({ last, seen }: Span) => [last, seen, last - hour]

/** The newest three, and how many there are. */
const freshOf = (
  { db, userId }: Context,
  span: Span,
  web: Web = { after: 0, sql: isNew, params: newSince(span) },
) =>
  db.all<Fresh>(
    `SELECT coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
      coalesce(s.title, f.title) AS outlet, t.title IS NOT NULL AS isAi, a.feed_id AS feedId, count(*) OVER () AS count,
      (SELECT max(n) FROM articles) AS newest, max(${isNoMail('a.feed_id')}) OVER () AS hasWeb
      FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
      JOIN subscriptions s ON s.feed_id = a.feed_id AND s.user_id = ? AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
      WHERE a.fetched_at > ? AND a.fetched_at <= ? AND iif(${isNoMail('a.feed_id')}, a.fetched_at > ? AND ${web.sql}, ${isNew})
      AND a.fetched_at > s.added_at + 60000 AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0
      AND coalesce(json_extract(s.options, '$.notify'), json_extract(d.options, '$.notify'), 1) = 1 ORDER BY a.published_at DESC LIMIT 3`,
    [
      userId,
      userId,
      Math.min(web.after || Number.POSITIVE_INFINITY, span.last - hour),
      span.now,
      web.after,
      ...web.params,
      ...newSince(span),
    ],
  )

/**
 * The server of a phone can tell about articles of websites instead of the phone, see phone-push.ts. So that the phone
 * can go on where the server stops, it keeps up to when one of them did, and when it last was the server.
 */
interface Told {
  until: number
  heardAt: number
}
const toldKey = 'device:news-told'

async function toldSoFar(
  { db, userId, host }: Context,
  { last, now }: Pick<Span, 'last' | 'now'>,
  server?: { heardAt: number },
): Promise<Told | undefined> {
  if (!host.push) return undefined
  const kept = (await readValue<Told | null>(db, userId, toldKey)) ?? undefined
  // A later time is from a clock that was ahead for a while.
  const known = kept && kept.until <= now ? kept : undefined
  if (!server) return known
  const heardAt = Math.max(server.heardAt, known?.heardAt ?? 0)
  const until = Math.max(heardAt, known?.until ?? last)
  if (until !== kept?.until || heardAt !== kept.heardAt)
    await db.batch([writeValue(userId, toldKey, { until, heardAt }, now)])
  return { until, heardAt }
}

/** After a message of the phone. Without a server, it is enough to know when that was. */
function toldNow(userId: string, now: number, told: Told, here?: Fresh[]): Statement[] {
  if (!here) return [writeValue(userId, toldKey, null, now)]
  return here[0]?.hasWeb ? [writeValue(userId, toldKey, { ...told, until: now }, now)] : []
}

/** The phone may find late what the server has told long ago. Without a date, only the time of the visit is known. */
const untold = ({ until, heardAt }: Told): Web => ({
  after: until,
  sql: `(a.published_at > ? OR a.published_at >= a.fetched_at - ${2 * minute})`,
  params: [heardAt],
})

function textOf(
  articles: Fresh[],
  detail: Settings['notifications']['detail'],
  isOutside = false,
): string {
  if (detail === 'count') return ''
  const lines = articles.map(({ title, excerpt, outlet, isAi, feedId }) =>
    isOutside && isMail(feedId)
      ? 'A private email'
      : [
          `${title} (${outlet}${isAi ? ', AI title' : ''})`,
          detail === 'summaries' && shorten(excerpt, 140),
        ]
          .filter(Boolean)
          .join('\n'),
  )
  const more = (articles[0]?.count ?? 0) - lines.length
  return [...lines, ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
}

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews(context: Context): Promise<void> {
  const { db, userId, host, now: clock, changed } = context
  const now = clock()
  const { notifications, timeZone } = await readSettings(db, userId)
  const isForOthers = (await readConnections(context)).some(({ sends }) => sends.news)
  if (!notifications.enabled && !isForOthers) {
    await db.run(
      "UPDATE settings SET value = 'null' WHERE user_id = ? AND key = 'news-sent' AND value <> 'null'",
      [userId],
    )
    return
  }
  const server = await newsFromServer(context)
  const sent = await readValue<number | null>(db, userId, 'news-sent')
  // They were off until now. What came in the meantime is not told afterwards.
  if (sent === null) {
    const [top] = await db.all<{ n: number }>('SELECT ifnull(max(n), 0) AS n FROM articles')
    await db.batch([
      writeValue(userId, 'news-sent', now, now),
      writeValue(userId, 'device:news-seen', top?.n, now),
      ...(host.push
        ? [writeValue(userId, toldKey, server ? { until: now, heardAt: 0 } : null, now)]
        : []),
    ])
    return
  }
  const pause = notifications.everyMinutes * minute
  // A later time is from a clock that was ahead for a while.
  const last = !sent || sent > now + pause ? now - pause : sent
  const told = await toldSoFar(context, { last, now }, server)
  if (now - last < pause || isQuiet(notifications, timeZone, now)) return
  const seen = await readValue<number>(db, userId, 'device:news-seen')
  const span = { last, seen: seen ?? Number.MAX_SAFE_INTEGER, now }
  // The server knows nothing of the emails here, so the phone always tells about those.
  const isLeft = server && !server.isGone
  const onlyMails = { after: now, sql: '1', params: [] }
  const here = await freshOf(context, span, isLeft ? onlyMails : told && untold(told))
  // A service that is connected here hears about everything.
  const articles = isLeft && isForOthers ? await freshOf(context, span) : here
  const count = articles[0]?.count ?? 0
  if (count === 0) return
  const mails = [...new Set(articles.map(({ feedId }) => feedId).filter(isMail))]
  await db.batch([
    noticeStatement({
      userId,
      kind: 'news',
      title: count === 1 ? '1 new article' : `${count} new articles`,
      body: textOf(articles, notifications.detail),
      mails,
      outside: mails.length > 0 ? textOf(articles, notifications.detail, true) : undefined,
      // The server of this phone has told it here already.
      status: here.length > 0 ? 'new' : 'seen',
      now,
    }),
    writeValue(userId, 'news-sent', now, now),
    writeValue(userId, 'device:news-seen', articles[0]?.newest, now),
    ...(told ? toldNow(userId, now, told, server && here) : []),
  ])
  changed('notices')
}
