import { readConnections } from './connectors/connections.ts'
import { excerpt as shorten } from './content/text.ts'
import { type Context, type PushSubscription, UserError } from './context.ts'
import { type Db, first, type Statement } from './db.ts'
import { newId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { isQuiet } from './quiet.ts'
import { readSettings, readValue, saveValue, writeValue } from './settings.ts'

/**
 * held: over the maximum of the day. unsure: the AI had no clear answer. Both are listed, and nobody is told.
 * withdrawn: taken back before anybody was told, see `followAlerts`.
 */
export type NoticeStatus = 'new' | 'seen' | 'held' | 'unsure' | 'asking' | 'rejected' | 'withdrawn'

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
 * from a backup, or when there was no connection. The same goes for the time in which the person did not follow it, on a
 * device that has visited the feed all along.
 */
export const isNews = `(a.fetched_at > max(s.added_at, ifnull(f.first_at, 0)) + 60000
  AND (s.removed_at = 0 OR ifnull(f.first_at, 0) >= s.added_at
    OR a.published_at NOT BETWEEN s.removed_at AND s.added_at))`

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

/** A round of sync that is under way for someone, and whether they have asked for new alerts since then. */
interface Hold {
  userId: string
  since: number
  isAsked?: boolean
}
const holds = new WeakMap<Db, Set<Hold>>()
/**
 * After that, a storage gives no answer, or the app slept and the background has told what came in the meantime. The
 * background itself waits for two minutes at most, see client/tell.ts, and before that perhaps for the window.
 */
const longestHold = 80_000

/** Alerts that come while someone syncs ring after that, because they may have changed on another device. */
export function holdAlerts<Result>(context: Context, syncing: Promise<Result>): Promise<Result> {
  const { db, userId, now } = context
  const hold = { userId, since: now() }
  holds.set(db, (holds.get(db) ?? new Set()).add(hold))
  const release = () => {
    clearTimeout(timer)
    releaseAlerts(context, [hold])
  }
  const timer = setTimeout(release, longestHold)
  return syncing.finally(release)
}

/** Whoever got a list without the alerts that were held hears that there is more. */
export function releaseAlerts(context: Context, some = holdsFor(context)) {
  for (const hold of some)
    if (holds.get(context.db)?.delete(hold) && hold.isAsked) context.changed('notices')
}

const holdsFor = ({ db, userId, now }: Context) =>
  [...(holds.get(db) ?? [])].filter(
    (hold) => hold.userId === userId && now() - hold.since < longestHold,
  )

/** From when on alerts are held. */
export const heldSince = (context: Context): number =>
  Math.min(Number.MAX_SAFE_INTEGER, ...holdsFor(context).map(({ since }) => since))

/** The same for a list that leaves them out. */
export function leaveOutSince(context: Context): number {
  for (const hold of holdsFor(context)) hold.isAsked = true
  return heldSince(context)
}

const pushKey = 'secret:push'

interface Browser extends PushSubscription {
  /** With which it is signed in. Unknown for one that signed up for push before December 2026. */
  session?: string
}

/** The browsers that hear of news while Flugpost is closed there. One that was signed out sees no more titles. */
export async function readBrowsers({ db, userId, now }: Context): Promise<Browser[]> {
  const browsers = (await readValue<Browser[]>(db, userId, pushKey)) ?? []
  if (browsers.length === 0) return browsers
  const rows = await db.all<{ id: string }>(
    'SELECT id FROM sessions WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)',
    [userId, now()],
  )
  const sessions = new Set(rows.map(({ id }) => id))
  return browsers.filter(({ session }) => !session || sessions.has(session))
}

export const saveBrowsers = (context: Context, list: Browser[]) => saveValue(context, pushKey, list)

/**
 * After someone signed out a browser. One whose session is not known may be the one that was meant. If it is another
 * one, it signs up again as soon as Flugpost is opened there.
 */
export async function forgetUnknownBrowsers(context: Context): Promise<void> {
  const browsers = await readBrowsers(context)
  const known = browsers.filter(({ session }) => session)
  if (known.length < browsers.length) await saveBrowsers(context, known)
}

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
  const browsers = await readBrowsers(context)
  if (!notice || !host.sendPush || browsers.length === 0) return
  const payload = JSON.stringify({ ...notice, body: notice.body.slice(0, 300) })
  const gone = new Set<string>()
  const results = await Promise.allSettled(
    browsers.map(async ({ endpoint, keys }) => {
      const isThere = await host.sendPush?.({ endpoint, keys }, payload)
      if (!isThere) gone.add(endpoint)
      return isThere
    }),
  )
  if (gone.size > 0)
    await saveBrowsers(
      context,
      (await readBrowsers(context)).filter(({ endpoint }) => !gone.has(endpoint)),
    )
  // One browser that got it is enough. Trying again would show it twice there.
  const hasArrived = results.some((result) => result.status === 'fulfilled' && result.value)
  if (!hasArrived && results.some(({ status }) => status === 'rejected'))
    throw new UserError('No browser could be reached for a notification.')
}
