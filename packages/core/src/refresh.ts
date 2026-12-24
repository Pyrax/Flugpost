import type { System } from './context.ts'
import { chunk, type Db, marks } from './db.ts'
import { explain, noAnswer, noWebsite, statusText } from './feed/health.ts'
import { isPage, readCalmly } from './feed/page.ts'
import { type ParsedFeed, shortTitle } from './feed/parse.ts'
import { findIcon } from './feed/previews.ts'
import { sourceOf } from './feed/sources.ts'
import { type HttpResponse, isAtHome, isOpenRss, mayOpen, wantsFeed } from './http.ts'
import { sentDays } from './snapshot.ts'
import { type Round, storeArticles } from './storing.ts'

export interface FeedRow {
  id: string
  url: string
  fetch_url: string
  site_url: string | null
  title: string
  icon_url: string | null
  etag: string | null
  last_modified: string | null
  fetched_at: number | null
  last_article_at: number | null
  failures: number
  error: string | null
}

const minute = 60_000
const day = 86_400_000

/** How many websites are asked at the same time. */
const parallel = 6

/** What is under way in one database. */
interface Desk {
  /** Feeds that wait for their visit or are visited now. */
  visits: Map<string, () => Promise<number>>
  /** The feed that is read and stored now, see `inTurn`. */
  turn: Promise<unknown>
  round: Round
  /** Looks for icons. That can wait until all articles are there. */
  icons: (() => Promise<void>)[]
  /** Whether any website has answered, and the feeds whose website was not found, see `tellMissing`. */
  isOnline: boolean
  missing: string[]
  /** Feeds that were asked for since the desk was empty, and those of them that were visited. */
  total: number
  done: number
  users: number
}

const desks = new WeakMap<Db, Desk>()

async function atDesk<T>(system: System, work: (desk: Desk) => Promise<T>): Promise<T> {
  const { db } = system
  const desk = desks.get(db) ?? {
    visits: new Map(),
    turn: Promise.resolve(),
    round: {},
    icons: [],
    isOnline: false,
    missing: [],
    total: 0,
    done: 0,
    users: 0,
  }
  desks.set(db, desk)
  desk.users++
  try {
    const result = await work(desk)
    await tellMissing(system, desk)
    await sideBySide(() => desk.icons.shift())
    return result
  } finally {
    if (--desk.users === 0) desks.delete(db)
  }
}

/** Someone who is offline finds no website at all. One that is missing while another one answers is really not there. */
async function tellMissing({ db, emit }: System, desk: Desk): Promise<void> {
  if (!desk.isOnline || desk.missing.length === 0) return
  for (const ids of chunk(desk.missing.splice(0)))
    await db.run(`UPDATE feeds SET error = ? WHERE error = ? AND id IN (${marks(ids.length)})`, [
      noWebsite,
      noAnswer,
      ...ids,
    ])
  emit({ type: 'changed', topics: ['feeds'] })
}

async function sideBySide(
  next: () => (() => Promise<unknown>) | undefined,
  workers = parallel,
): Promise<void> {
  const worker = async () => {
    for (let work = next(); work; work = next()) await work()
  }
  await Promise.all(Array.from({ length: workers }, worker))
}

/**
 * Visits every feed that is due. One that is visited already, because someone asked a moment ago, is not visited twice.
 * `onVisit` tells how far all of this is together.
 */
export async function refreshDue(
  system: System,
  limit = 40,
  onVisit?: (done: number, total: number) => void,
): Promise<number> {
  // No pause is longer than a day. A later time is from a clock that was ahead for a while.
  const due = await system.db.all<FeedRow>(
    `SELECT f.* FROM feeds f WHERE (next_fetch_at <= ? OR next_fetch_at > ?) AND EXISTS
      (SELECT 1 FROM subscriptions s WHERE s.feed_id = f.id AND s.deleted = 0) ORDER BY next_fetch_at LIMIT ?`,
    [system.now(), system.now() + day, limit],
  )
  if (due.length === 0) return 0
  return atDesk(system, async (desk) => {
    let added = 0
    const inLine = (feeds: FeedRow[], rest = 0) => {
      const visits = feeds.map((feed) => visitOf(system, desk, feed))
      return () => {
        const visit = visits.shift()
        return (
          visit &&
          (async () => {
            // Several work side by side, so the sum is read only after the visit.
            const found = await visit()
            added += found
            onVisit?.(desk.done, desk.total)
            if (rest && visits.length > 0) await new Promise((resolve) => setTimeout(resolve, rest))
          })
        )
      }
    }
    // Open RSS blocks whoever asks for several feeds at the same moment, so these get one worker that takes breaks.
    const isShy = (feed: FeedRow) => isOpenRss(feed.fetch_url)
    const shy = due.filter(isShy)
    const others = due.filter((feed) => !isShy(feed))
    await Promise.all([sideBySide(inLine(others)), sideBySide(inLine(shy, 2000), 1)])
    return added
  })
}

/** Visits one feed now, also when it waits in a line. Never throws, see `visitNow`. */
export const refreshFeed = (system: System, feed: FeedRow): Promise<number> =>
  atDesk(system, (desk) => visitOf(system, desk, feed)())

/** The visit that waits or runs already, or a new one. */
function visitOf(system: System, desk: Desk, feed: FeedRow): () => Promise<number> {
  const known = desk.visits.get(feed.id)
  if (known) return known
  let running: Promise<number> | undefined
  const visit = () => {
    running ??= visitNow(system, desk, feed).finally(() => {
      desk.visits.delete(feed.id)
      desk.done++
    })
    return running
  }
  desk.total++
  desk.visits.set(feed.id, visit)
  return visit
}

/**
 * Feeds are loaded side by side but read and stored one after the other. Otherwise two that bring the same story at once
 * would not see each other, and each could use up the daily maximum of an alert.
 */
function inTurn<T>(desk: Desk, work: () => Promise<T>): Promise<T> {
  const mine = desk.turn.catch(() => {}).then(work)
  desk.turn = mine
  return mine
}

/** Visits a feed and stores what is new. Never throws: a failure is saved with the feed and shown to the reader. */
async function visitNow(system: System, desk: Desk, feed: FeedRow): Promise<number> {
  const { db, http, now } = system
  try {
    const headers = wantsFeed(feed.fetch_url)
    if (feed.etag) headers['If-None-Match'] = feed.etag
    if (feed.last_modified) headers['If-Modified-Since'] = feed.last_modified
    const response = await http(feed.fetch_url, { headers })
    if (!isAtHome(feed.url)) desk.isOnline = true
    if (response.status === 304) {
      await saveVisit(db, feed, response, undefined, now())
      return 0
    }
    if (!response.ok) throw new Error(sourceOf(feed.url)?.gone ?? statusText(response.status))
    const added = await inTurn(desk, () => take(system, desk, feed, response))
    // Rules may have raised an alert for one of them.
    if (added > 0) system.emit({ type: 'changed', topics: ['articles', 'feeds', 'notices'] })
    return added
  } catch (error) {
    const problem = explain(error)
    const isUnsure = problem === noWebsite && feed.error !== noWebsite
    if (isUnsure) desk.missing.push(feed.id)
    const failures = feed.failures + 1
    const wait = Math.min(day, 15 * minute * 2 ** Math.min(failures, 7))
    // The visit does not count, so that the next one is still the first where none worked yet.
    await db.run('UPDATE feeds SET failures = ?, error = ?, next_fetch_at = ? WHERE id = ?', [
      failures,
      isUnsure ? noAnswer : problem,
      now() + wait,
      feed.id,
    ])
    system.emit({ type: 'changed', topics: ['feeds'] })
    return 0
  }
}

async function take(
  system: System,
  desk: Desk,
  feed: FeedRow,
  response: HttpResponse,
): Promise<number> {
  const { db, now } = system
  const address = isPage(feed.url) ? feed.url : feed.fetch_url
  const parsed = await readCalmly(response.text, address, now())
  const added = await storeArticles(system, feed, parsed, desk.round)
  // Pages often have no dates, so only the top of the list counts as new there.
  if (!feed.fetched_at) {
    await markOldRead(system, feed.id, undefined, isPage(feed.url) ? 0 : 7)
    await forgetOldNames(db, feed.id, parsed.title)
  }
  await saveVisit(db, feed, response, parsed, now())
  if (!feed.icon_url && !parsed.iconUrl)
    desk.icons.push(() => saveIcon(system, feed, parsed).catch(() => {}))
  return added
}

async function saveIcon({ db, http, emit }: System, feed: FeedRow, parsed: ParsedFeed) {
  const { siteUrl, logoUrl } = parsed
  const found = siteUrl && mayOpen(siteUrl, feed.url) ? await findIcon(http, siteUrl) : undefined
  const icon = found ?? logoUrl
  if (!icon) return
  await db.run('UPDATE feeds SET icon_url = ? WHERE id = ? AND icon_url IS NULL', [icon, feed.id])
  emit({ type: 'changed', topics: ['feeds'] })
}

/** Another reader exports the title of a feed also when nobody gave it a name. */
async function forgetOldNames(db: Db, id: string, title: string): Promise<void> {
  const named = await db.all<{ user_id: string; title: string }>(
    'SELECT user_id, title FROM subscriptions WHERE feed_id = ? AND title IS NOT NULL',
    [id],
  )
  for (const { user_id, title: name } of named)
    if (shortTitle(name) === title)
      await db.run(
        `UPDATE subscriptions SET title = NULL, title_changed_at = title_changed_at + 1 WHERE feed_id = ? AND user_id = ?`,
        [id, user_id],
      )
}

/**
 * A new feed should not start with hundreds of unread articles: only the last week, and at least five, stay unread. One
 * that came from another device was new when it was added there. The person did not read any of them, so such a mark has
 * no time and never counts on another device.
 */
export async function markOldRead(
  { db, now }: System,
  id: string,
  userId?: string,
  days = 7,
): Promise<void> {
  await db.run(
    `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT s.user_id, a.id, 1, 0 FROM
      (SELECT id, published_at, row_number() OVER (ORDER BY published_at DESC) AS place FROM articles WHERE feed_id = ?) a
      JOIN subscriptions s ON s.feed_id = ? AND s.deleted = 0 ${userId ? 'AND s.user_id = ?' : ''}
      WHERE a.place > 5 AND a.published_at < min(?, max(s.added_at, ?) - ?) ON CONFLICT DO NOTHING`,
    [
      id,
      id,
      ...(userId ? [userId] : []),
      now(),
      // Pages have no dates of their own, so there the time of this visit counts.
      days === 0 ? now() : now() - (sentDays - days) * day,
      days * day,
    ],
  )
}

async function saveVisit(
  db: Db,
  feed: FeedRow,
  response: HttpResponse,
  parsed: ParsedFeed | undefined,
  now: number,
) {
  const latest = Math.max(
    feed.last_article_at ?? 0,
    ...(parsed?.articles.map((article) => article.publishedAt ?? 0) ?? []),
  )
  await db.run(
    `UPDATE feeds SET failures = 0, error = NULL, fetched_at = ?, next_fetch_at = ?, etag = ?, last_modified = ?,
      last_article_at = ?, fetch_url = ?, title = ?, site_url = ?, description = coalesce(?, description),
      icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang) WHERE id = ?`,
    [
      now,
      now + pause(latest, now, await shortestPause(db, feed.id), parsed?.ttl),
      response.headers.get('etag') ?? feed.etag,
      response.headers.get('last-modified') ?? feed.last_modified,
      latest || null,
      response.movedTo ?? feed.fetch_url,
      parsed?.title ?? feed.title,
      parsed?.siteUrl ?? feed.site_url,
      parsed?.description ?? null,
      parsed?.iconUrl ?? null,
      parsed?.lang ?? null,
      feed.id,
    ],
  )
}

/** Quiet feeds are visited less often, which saves traffic on both sides. */
function pause(latest: number, now: number, wish: number, ttl = 0): number {
  const age = now - latest
  const base = age > 30 * day ? 12 * 60 : age > 7 * day ? 180 : 15
  return Math.max(base, wish, Math.min(ttl, 1440)) * minute
}

/** The reader who wants this feed most often decides. */
async function shortestPause(db: Db, id: string): Promise<number> {
  const rows = await db.all<{ value: string | null }>(
    `SELECT DISTINCT x.value FROM subscriptions s LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'refreshMinutes'
      WHERE s.feed_id = ? AND s.deleted = 0`,
    [id],
  )
  return Math.min(...rows.map(({ value }) => (value === null ? 30 : Number(value) || 30)), 1440)
}
