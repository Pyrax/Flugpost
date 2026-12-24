import { sideBySide } from './breathe.ts'
import type { System } from './context.ts'
import { chunk, type Db, first, marks, type Statement } from './db.ts'
import { explain, noAnswer, noWebsite, statusText } from './feed/health.ts'
import { takePage } from './feed/kept.ts'
import { isPage, readCalmly } from './feed/page.ts'
import { type ParsedFeed, shortTitle } from './feed/parse.ts'
import { findIcon } from './feed/previews.ts'
import { sourceOf } from './feed/sources.ts'
import { type HttpResponse, isAtHome, isOpenRss, mayOpen, userAgent, wantsFeed } from './http.ts'
import { hashId } from './id.ts'
import { openPost, type Post } from './mail/post.ts'
import { isMail } from './mail/privacy.ts'
import { visitMail } from './mail/visit.ts'
import { NoServer } from './mail/wire.ts'
import { hostIn, isOnline } from './online.ts'
import { longestKeep } from './prune.ts'
import { sentDays } from './snapshot.ts'
import { compareArticles, type Round, storeArticles } from './storing.ts'

export interface FeedRow {
  id: string
  url: string
  fetch_url: string
  site_url: string | null
  title: string
  icon_url: string | null
  etag: string | null
  last_modified: string | null
  print: string | null
  ttl: number | null
  fetched_at: number | null
  last_article_at: number | null
  failures: number
  error: string | null
  mail: string | null
}

const minute = 60_000
const day = 86_400_000

/** How many websites are asked at the same time. */
const parallel = 6

/** What is under way in one database. */
interface Desk {
  /** Feeds that wait for their visit or are visited now. */
  visits: Map<string, () => Promise<number>>
  /** The feed that is read now and the one that is stored now, see `inTurn`. */
  turns: { read: Promise<unknown>; store: Promise<unknown> }
  round: Round
  /** The mailboxes that are open. */
  post: Post
  /** Looks for icons. That can wait until all articles are there. */
  icons: (() => Promise<void>)[]
  /** Whether any website has answered, and the feeds whose website was not found, see `tellMissing`. */
  isOnline: boolean
  missing: string[]
  /** Feeds that got no answer at all, with their websites, see `forgive`. */
  unanswered: Map<string, string | undefined>
  /** Feeds that were asked for since nothing was under way, and those of them that were visited. */
  total: number
  done: number
  users: number
}

const desks = new WeakMap<Db, Desk>()

async function atDesk<T>(system: System, work: (desk: Desk) => Promise<T>): Promise<T> {
  const { db, host } = system
  const desk = desks.get(db) ?? {
    visits: new Map(),
    turns: { read: Promise.resolve(), store: Promise.resolve() },
    round: {},
    post: openPost(host),
    icons: [],
    isOnline: false,
    missing: [],
    unanswered: new Map(),
    total: 0,
    done: 0,
    users: 0,
  }
  desks.set(db, desk)
  desk.users++
  try {
    const result = await work(desk)
    if (desk.unanswered.size > 0) await forgive(system, desk)
    await tellMissing(system, desk)
    await sideBySide(desk.icons, parallel)
    return result
  } finally {
    if (--desk.users === 0) {
      desks.delete(db)
      desk.post.close()
    }
  }
}

/** Someone who is offline finds no website at all. One that is missing while others answer is really not there. */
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

/**
 * A device without a network is no fault of the feeds, so they do not have to wait for hours once it is back. The
 * network can also end in the middle of a round, for example because someone left the app on Android.
 */
async function forgive(system: System, desk: Desk): Promise<void> {
  const unanswered = [...desk.unanswered]
  desk.unanswered.clear()
  const answers = await isOnline(system, new Set(unanswered.map(([, host]) => host)))
  desk.isOnline = answers ?? desk.isOnline
  if (desk.isOnline) return
  const isOffline = answers === false
  if (isOffline) desk.missing.length = 0
  for (const ids of chunk(unanswered.map(([id]) => id)))
    await system.db.run(
      `UPDATE feeds SET failures = max(failures - ?, 0), next_fetch_at = min(next_fetch_at, ?)
        WHERE id IN (${marks(ids.length)})`,
      [isOffline ? 1 : 0, system.now() + (isOffline ? 5 : 30) * minute, ...ids],
    )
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
    const visitAll = (feeds: FeedRow[], workers: number, rest = 0) => {
      const visits = feeds.map((feed) => {
        const visit = visitOf(system, desk, feed)
        return async () => {
          // Several work side by side, so the sum is read only after the visit.
          const found = await visit()
          added += found
          onVisit?.(desk.done, desk.total)
          if (rest && visits.length > 0) await new Promise((resolve) => setTimeout(resolve, rest))
        }
      })
      return sideBySide(visits, workers)
    }
    // Open RSS blocks whoever asks for several feeds at the same moment, so these get one worker that takes breaks.
    const isShy = (feed: FeedRow) => isOpenRss(feed.fetch_url)
    const shy = due.filter(isShy)
    const others = due.filter((feed) => !isShy(feed))
    await Promise.all([visitAll(others, parallel), visitAll(shy, 1, 2000)])
    return added
  })
}

/**
 * Visits one feed now, also when it waits in a line. Never throws, see `visitNow`. Someone waits for the articles, so
 * the icon comes later.
 */
export const refreshFeed = (system: System, feed: FeedRow): Promise<number> =>
  new Promise((resolve, reject) => {
    atDesk(system, async (desk) => resolve(await visitOf(system, desk, feed)())).catch(reject)
  })

/**
 * Changes something about a feed while nothing visits it. When that returns true, the feed is visited afterwards, and
 * nobody else can come first.
 */
export const changeFeed = (
  system: System,
  id: string,
  change: () => Promise<boolean>,
): Promise<number> =>
  atDesk(system, async (desk) => {
    for (let known = desk.visits.get(id); known; known = desk.visits.get(id)) await known()
    const work = async () => {
      const feed = (await change()) && (await rowOf(system.db, id))
      return feed ? visitNow(system, desk, feed) : 0
    }
    const mine = work().finally(() => desk.visits.delete(id))
    desk.visits.set(id, () => mine.catch(() => 0))
    return mine
  })

const rowOf = (db: Db, id: string) => first<FeedRow>(db, 'SELECT * FROM feeds WHERE id = ?', [id])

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
  // Icons of the last visits may still be on their way.
  if (desk.visits.size === 0) Object.assign(desk, { round: {}, total: 0, done: 0 })
  desk.total++
  desk.visits.set(feed.id, visit)
  return visit
}

/**
 * Feeds are loaded side by side, but only one at a time is read, because more would hold up everything else for longer.
 * Why only one is stored at a time, see `storeArticles`.
 */
function inTurn<T>({ turns }: Desk, part: keyof Desk['turns'], work: () => Promise<T>): Promise<T> {
  const mine = turns[part].catch(() => {}).then(work)
  turns[part] = mine
  return mine
}

/** Visits a feed and stores what is new. Never throws: a failure is saved with the feed and shown to the reader. */
async function visitNow(system: System, desk: Desk, feed: FeedRow): Promise<number> {
  const { db, http, host, now } = system
  const begin = now()
  let hasAnswer = false
  try {
    if (isMail(feed.id)) return await takeMail(system, desk, feed.id)
    const headers = wantsFeed(feed.fetch_url)
    if (feed.etag) headers['If-None-Match'] = feed.etag
    if (feed.last_modified) headers['If-Modified-Since'] = feed.last_modified
    const found = feed.fetched_at ? undefined : takePage(http, feed.fetch_url)
    const response = found ?? (await http(feed.fetch_url, { headers }))
    hasAnswer = true
    if (!isAtHome(feed.url)) desk.isOnline = true
    // Many websites send the same file again instead of saying that nothing is new. What is taken from it also depends on
    // the days that articles are kept, and on this version of the app.
    desk.round.keepDays ??= longestKeep(db)
    const print = response.ok
      ? hashId(`${userAgent} ${await desk.round.keepDays} ${response.text}`)
      : feed.print
    // A page without dates always counts as new, and an icon that was not found is looked for again.
    const isSame = response.ok && print === feed.print && feed.icon_url && !isPage(feed.url)
    if (response.status === 304 || isSame) {
      const readers = await readersOf(db, feed.id)
      await db.batch([visitStatement(feed, response, undefined, readers, now())])
      return 0
    }
    if (!response.ok) throw new Error(sourceOf(feed.url)?.gone ?? statusText(response.status))
    const address = isPage(feed.url) ? feed.url : feed.fetch_url
    const parsed = await inTurn(desk, 'read', () => readCalmly(response.text, address, now()))
    return await take(system, desk, { ...feed, print }, response, parsed)
  } catch (error) {
    const isSilent = feed.mail ? error instanceof NoServer : !hasAnswer && !isAtHome(feed.url)
    // Nothing is noted, so the feed is still due, and the next round asks again.
    if (isSilent && (await host.wasAway?.(begin))) return 0
    if (isSilent) desk.unanswered.set(feed.id, hostIn(feed.fetch_url))
    await noteFailure(system, desk, feed, error)
    return 0
  }
}

async function noteFailure({ db, now, emit }: System, desk: Desk, feed: FeedRow, error: unknown) {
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
  emit({ type: 'changed', topics: ['feeds'] })
}

/** What a visit leaves behind besides the articles. */
type Answer = Pick<HttpResponse, 'status' | 'movedTo' | 'headers'>

/** A mailbox knows nothing of all this, but how far it was read is the same as the mark of a file. */
async function takeMail(system: System, desk: Desk, id: string): Promise<number> {
  // While this visit waited, the person may have chosen other emails or disconnected the mailbox.
  const feed = await rowOf(system.db, id)
  if (!feed?.mail) return 0
  const { parsed, position } = await visitMail(system, desk.post, feed)
  const answer = { status: 200, headers: new Headers({ etag: position }) }
  return take(system, desk, feed, answer, parsed)
}

async function take(
  system: System,
  desk: Desk,
  feed: FeedRow,
  response: Answer,
  parsed: ParsedFeed,
): Promise<number> {
  const { db, now } = system
  const [found, readers] = await Promise.all([
    compareArticles(system, feed, parsed, desk.round),
    readersOf(db, feed.id),
  ])
  const { stored } = await inTurn(desk, 'store', () =>
    storeArticles(system, feed, found, desk.round, [
      ...(feed.fetched_at
        ? []
        : [
            // Pages often have no dates, so only the top of the list counts as new there.
            oldRead(now(), feed.id, undefined, isPage(feed.url) ? 0 : 7),
            ...forgetOldNames(readers, feed.id, parsed.title),
          ]),
      visitStatement(feed, response, parsed, readers, now()),
    ]),
  )
  const added = await stored
  if (!feed.icon_url && !parsed.iconUrl && !feed.mail)
    desk.icons.push(() => saveIcon(system, feed, parsed).catch(() => {}))
  // Rules may have raised an alert for one of them.
  if (added > 0) system.emit({ type: 'changed', topics: ['articles', 'feeds', 'notices'] })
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

interface Reader {
  user_id: string
  title: string | null
  minutes: string | null
}

const readersOf = (db: Db, id: string) =>
  db.all<Reader>(
    `SELECT s.user_id, s.title, x.value AS minutes FROM subscriptions s
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'refreshMinutes' WHERE s.feed_id = ? AND s.deleted = 0`,
    [id],
  )

/** Another reader exports the title of a feed also when nobody gave it a name. */
const forgetOldNames = (readers: Reader[], id: string, title: string): Statement[] =>
  readers
    .filter((reader) => reader.title !== null && shortTitle(reader.title) === title)
    .map(({ user_id }) => ({
      sql: 'UPDATE subscriptions SET title = NULL, title_changed_at = title_changed_at + 1 WHERE feed_id = ? AND user_id = ?',
      params: [id, user_id],
    }))

/**
 * A new feed should not start with hundreds of unread articles: only the last week, and at least five, stay unread. One
 * that came from another device was new when it was added there. The person did not read any of them, so such a mark has
 * no time and never counts on another device.
 */
const oldRead = (now: number, id: string, userId?: string, days = 7): Statement => ({
  sql: `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT s.user_id, a.id, 1, 0 FROM
      (SELECT id, published_at, row_number() OVER (ORDER BY published_at DESC) AS place FROM articles WHERE feed_id = ?) a
      JOIN subscriptions s ON s.feed_id = ? AND s.deleted = 0 ${userId ? 'AND s.user_id = ?' : ''}
      WHERE a.place > 5 AND a.published_at < min(?, max(s.added_at, ?) - ?) ON CONFLICT DO NOTHING`,
  params: [
    id,
    id,
    ...(userId ? [userId] : []),
    now,
    // Pages have no dates of their own, so there the time of this visit counts.
    days === 0 ? now : now - (sentDays - days) * day,
    days * day,
  ],
})

export const markOldRead = ({ db, now }: System, id: string, userId: string): Promise<void> =>
  db.batch([oldRead(now(), id, userId)])

function visitStatement(
  feed: FeedRow,
  response: Answer,
  parsed: ParsedFeed | undefined,
  readers: Reader[],
  now: number,
): Statement {
  const latest = Math.max(
    feed.last_article_at ?? 0,
    ...(parsed?.articles.map((article) => article.publishedAt ?? 0) ?? []),
  )
  const { ttl } = parsed ?? feed
  // The reader who wants this feed most often decides.
  const wishes = readers.map(({ minutes }) => Number(minutes) || 30)
  return {
    sql: `UPDATE feeds SET failures = 0, error = NULL, fetched_at = ?, next_fetch_at = ?, etag = ?, last_modified = ?, print = ?, ttl = ?,
      last_article_at = ?, fetch_url = ?, title = ?, site_url = ?, description = coalesce(?, description),
      icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang) WHERE id = ?`,
    params: [
      now,
      // Mail servers are there for being asked often, and one visit serves all feeds of a mailbox.
      now +
        pause(
          feed.mail ? now : latest,
          now,
          Math.min(...wishes, 1440),
          (response.status !== 304 && ttl) || 0,
        ),
      response.headers.get('etag') ?? feed.etag,
      response.headers.get('last-modified') ?? feed.last_modified,
      // The new address may change what links in the file mean.
      response.movedTo ? null : feed.print,
      ttl ?? null,
      latest || null,
      response.movedTo ?? feed.fetch_url,
      parsed?.title ?? feed.title,
      parsed?.siteUrl ?? feed.site_url,
      parsed?.description ?? null,
      parsed?.iconUrl ?? null,
      parsed?.lang ?? null,
      feed.id,
    ],
  }
}

/** Quiet feeds are visited less often, which saves traffic on both sides. */
function pause(latest: number, now: number, wish: number, ttl = 0): number {
  const age = now - latest
  const base = age > 30 * day ? 12 * 60 : age > 7 * day ? 180 : 15
  return Math.max(base, wish, Math.min(ttl, 1440)) * minute
}
