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
  newest: number
  /** When the first of those from a website came. */
  webSince: number | null
}

/** What came since the last message of this device. */
interface Span {
  last: number
  seen: number
  now: number
}

/** Which articles of websites count, when a server tells about them as well. */
interface Web {
  after: number
  sql: string
  params: number[]
}

const minute = 60_000
const hour = 60 * minute

/**
 * What the server cannot have known at the time of its last message. This phone may find an article later than the
 * server did. Without a date, only the time of the visit is known, so these get some time.
 */
const unknownAt = (told: number, patience = 0): Omit<Web, 'after'> => ({
  sql: `iif(a.published_at < a.fetched_at - ${2 * minute}, a.published_at > ?, a.fetched_at > ?)`,
  params: [told, told + patience],
})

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
      (SELECT max(n) FROM articles) AS newest, min(iif(${isNoMail('a.feed_id')}, a.fetched_at, NULL)) OVER () AS webSince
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

const doneKey = 'device:news-done'

/**
 * Up to when somebody has told about the articles of websites, be it this phone or its server, see phone-push.ts.
 * Either of them may be the only one tomorrow, and then begins here.
 */
async function doneUntil(
  { db, userId, host }: Context,
  { last, now }: Pick<Span, 'last' | 'now'>,
  told?: number,
): Promise<number> {
  if (!host.push) return 0
  const kept = await readValue<number>(db, userId, doneKey)
  // A later time is from a clock that was ahead for a while.
  const known = kept && kept <= now ? kept : 0
  if (told === undefined) return known
  const done = Math.max(told, known || last)
  if (done !== kept) await db.batch([writeValue(userId, doneKey, done, now)])
  return done
}

/**
 * What a phone tells itself while its server does too. The server knows nothing of the emails here. And when it has
 * been silent for an hour longer than the person wants to wait, the phone tells about its websites as well.
 */
async function freshBeside(
  context: Context,
  { notifications, timeZone }: Settings,
  span: Span,
  { told, done }: { told: number; done: number },
): Promise<Fresh[]> {
  const { now } = span
  const pause = notifications.everyMinutes * minute
  // After the night, the server gets its hour as well.
  if (told + pause + hour <= now && !isQuiet(notifications, timeZone, now - hour)) {
    const fresh = await freshOf(context, span, { after: done, ...unknownAt(told, pause) })
    const { webSince } = fresh[0] ?? {}
    if (!webSince || webSince <= now - hour) return fresh
  }
  return freshOf(context, span, { after: now, sql: '1', params: [] })
}

/** Tells a reader about new articles, no more often than they asked for. */
export async function announceNews(context: Context): Promise<void> {
  const { db, userId, host, now: clock, changed } = context
  const now = clock()
  const settings = await readSettings(db, userId)
  const { notifications, timeZone } = settings
  const isForOthers = (await readConnections(context)).some(({ sends }) => sends.news)
  if (!notifications.enabled && !isForOthers) {
    await db.run(
      "UPDATE settings SET value = 'null' WHERE user_id = ? AND key = 'news-sent' AND value <> 'null'",
      [userId],
    )
    return
  }
  const sent = await readValue<number | null>(db, userId, 'news-sent')
  // They were off until now. What came in the meantime is not told afterwards.
  if (sent === null) {
    const [top] = await db.all<{ n: number }>('SELECT ifnull(max(n), 0) AS n FROM articles')
    await db.batch([
      writeValue(userId, 'news-sent', now, now),
      writeValue(userId, 'device:news-seen', top?.n, now),
      ...(host.push ? [writeValue(userId, doneKey, now, now)] : []),
    ])
    return
  }
  const pause = notifications.everyMinutes * minute
  // A later time is from a clock that was ahead for a while.
  const last = !sent || sent > now + pause ? now - pause : sent
  const told = await lastTold(context)
  const done = await doneUntil(context, { last, now }, told)
  if (now - last < pause || isQuiet(notifications, timeZone, now)) return
  const seen = await readValue<number>(db, userId, 'device:news-seen')
  const span = { last, seen: seen ?? Number.MAX_SAFE_INTEGER, now }
  const here =
    told === undefined
      ? await freshOf(context, span, done > last ? { after: done, ...unknownAt(done) } : undefined)
      : await freshBeside(context, settings, span, { told, done })
  // A service that is connected here hears about everything.
  const articles = told !== undefined && isForOthers ? await freshOf(context, span) : here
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
      // The server of this phone has told it here already.
      status: here.length > 0 ? 'new' : 'seen',
      now,
    }),
    writeValue(userId, 'news-sent', now, now),
    writeValue(userId, 'device:news-seen', articles[0]?.newest, now),
    ...(told !== undefined && here[0]?.webSince ? [writeValue(userId, doneKey, now, now)] : []),
  ])
  changed('notices')
}
