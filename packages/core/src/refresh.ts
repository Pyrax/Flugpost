import { sideBySide } from './breathe.ts'
import type { System } from './context.ts'
import { chunk, type Db, first, marks, runAll, type Statement, storageTrouble } from './db.ts'
import { explain, noAnswer, noWebsite, statusText, tooFast } from './feed/health.ts'
import { type Hub, hubOf } from './feed/hub.ts'
import { takePage } from './feed/kept.ts'
import { isPage, pageMark, readCalmly } from './feed/page.ts'
import { type ParsedFeed, readWith } from './feed/parse.ts'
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
import { forgetOldNames, oldRead, type Reader, readersOf } from './readers.ts'
import { askedToWait, cachedFor, type Hearing, habit, isTold, pauseAfter } from './rhythm.ts'
import { troubleKey } from './settings.ts'
import { compareArticles, type Found, type Round, storeArticles } from './storing.ts'
import { inTurn } from './turns.ts'

export interface FeedRow extends Hearing {
  id: string
  url: string
  fetch_url: string
  site_url: string | null
  title: string
  icon_url: string | null
  etag: string | null
  last_modified: string | null
  print: string | null
  listed: string | null
  ttl: number | null
  fetched_at: number | null
  last_article_at: number | null
  failures: number
  error: string | null
  mail: string | null
  hub: string | null
  hub_topic: string | null
  hub_asked_at: number | null
  hub_tries: number
}

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

/** How many websites are asked at the same time. */
const parallel = 6

/** What is under way in one database. */
interface Desk {
  /** Feeds that wait for their visit or are visited now. */
  visits: Map<string, () => Promise<number>>
  round: Round
  /** The mailboxes that are open. */
  post: Post
  /** Looks for icons and asks hubs. That can wait until all articles are there. */
  later: (() => Promise<void>)[]
  /** How many hubs were asked. Hosts allow only so many requests. */
  asked: number
  /** Websites that want to be left alone, and until when. */
  resting: Map<string, number>
  /** Whether any website has answered, the feeds whose website was not found, and all without an answer, see `judge`. */
  isOnline: boolean
  missing: string[]
  unanswered: Map<string, FeedRow>
  /** Feeds that were asked for since nothing was under way, and those of them that were visited. */
  wanted: Set<string>
  done: Set<string>
  users: number
}

const desks = new WeakMap<Db, Desk>()
/** The feeds that got no answer because there was no network, until it is back. */
const cutOff = new WeakMap<Db, Set<string>>()

async function atDesk<T>(system: System, work: (desk: Desk) => Promise<T>): Promise<T> {
  const { db, host, now } = system
  const desk = desks.get(db) ?? {
    visits: new Map(),
    round: {},
    post: openPost(host, now),
    later: [],
    asked: 0,
    resting: new Map(),
    isOnline: false,
    missing: [],
    unanswered: new Map(),
    wanted: new Set(),
    done: new Set(),
    users: 0,
  }
  desks.set(db, desk)
  desk.users++
  try {
    const result = await work(desk)
    if (desk.unanswered.size > 0 || desk.missing.length > 0) await judge(system, desk)
    await sideBySide(desk.later, parallel)
    return result
  } finally {
    if (--desk.users === 0) {
      desks.delete(db)
      desk.post.close()
    }
  }
}

/**
 * A device without a network is no fault of the feeds, so they do not have to wait for hours once it is back. The
 * network can also end in the middle of a round, for example because someone left the app on Android. The feeds stay due
 * until this is known, because Android may end the round before that.
 */
async function judge(system: System, desk: Desk): Promise<void> {
  const { db, now, emit } = system
  const silent = [...desk.unanswered.values()]
  const missing = desk.missing.splice(0)
  desk.unanswered.clear()
  // Read before the question, because the next round may begin meanwhile.
  const hasAnswer = desk.isOnline
  const websites = new Set(silent.map((feed) => hostIn(feed.fetch_url)))
  const isThere = silent.length > 0 ? await isOnline(system, websites) : undefined
  if (isThere === false)
    cutOff.set(db, new Set([...(cutOff.get(db) ?? []), ...silent.map(({ id }) => id)]))
  const longest = isThere || hasAnswer ? day : 30 * minute
  await runAll(
    db,
    silent.map((feed) =>
      isThere === false
        ? {
            sql: 'UPDATE feeds SET next_fetch_at = ? WHERE id = ?',
            params: [now() + 5 * minute, feed.id],
          }
        : failureStatement(feed, now(), 0, longest),
    ),
  )
  // Someone who is offline finds no website at all. One that is missing while others answer is really not there.
  if (missing.length === 0 || !(isThere ?? hasAnswer)) return
  for (const ids of chunk(missing))
    await db.run(`UPDATE feeds SET error = ? WHERE error = ? AND id IN (${marks(ids.length)})`, [
      noWebsite,
      noAnswer,
      ...ids,
    ])
  emit({ type: 'changed', topics: ['feeds'] })
}

/**
/**
 * After a round without a network, the feeds wait for some minutes, and so does what needs an AI or another service.
 * One small question tells whether the network is back, and then everything is due at once.
 */
export async function lookForNetwork(system: System): Promise<void> {
  const { db, now } = system
  const put = cutOff.get(db)
  if (!put || !(await isOnline(system, new Set()))) return
  cutOff.delete(db)
  await db.batch([
    ...chunk([...put]).map((ids) => ({
      sql: `UPDATE feeds SET next_fetch_at = min(next_fetch_at, ?) WHERE id IN (${marks(ids.length)})`,
      params: [now(), ...ids],
    })),
    {
      sql: `UPDATE settings SET value = json_set(value, '$.until', 0) WHERE key LIKE ? AND value <> 'null'`,
      params: [troubleKey('%')],
    },
  ])
}

/**
 * Visits every feed that is due. One that is visited already, because someone asked a moment ago, is not visited twice.
 * `onVisit` tells how far all of this is together.
 */
export async function refreshDue(
  system: System,
  limit: number,
  onVisit?: (done: number, total: number) => void,
): Promise<number> {
  // No pause is much longer than a day. A later time is from a clock that was ahead for a while, and so is a last visit
  // in the future. A rest that came after that visit still counts. New feeds go first, and those with news according to
  // their hub, unless it says so all the time. When there are too many for the host, all other pauses grow by the same
  // factor. The time since the last good visit is no pause when a website is down. Only for the first in this line, the
  // database looks whether someone still follows them, because Cloudflare counts every row that it reads.
  const time = system.now()
  const due = await system.db.all<FeedRow>(
    `SELECT * FROM (SELECT * FROM feeds WHERE next_fetch_at <= ? OR next_fetch_at > ?
          OR (fetched_at > ? AND rest_until IS NULL)
        ORDER BY next_fetch_at > ifnull(fetched_at, next_fetch_at)
          AND (ifnull(told_at, 0) <= fetched_at OR fetched_at > ?),
          abs((? - next_fetch_at) * 1.0 / min(next_fetch_at - fetched_at, ${day})) DESC NULLS FIRST LIMIT -1) f
      WHERE EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = f.id AND s.deleted = 0) LIMIT ?`,
    [time, time + day + hour, time + 5 * minute, time - 5 * minute, time, limit],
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
          onVisit?.(desk.done.size, desk.wanted.size)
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
 * Visits one feed now, also when it waits in a line. When it throws, see `visitNow`. Someone waits for the articles, so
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
      desk.done.add(feed.id)
      // It has been asked since, and has to wait like any other.
      cutOff.get(system.db)?.delete(feed.id)
    })
    return running
  }
  // Icons of the last visits may still be on their way.
  if (desk.visits.size === 0)
    Object.assign(desk, {
      round: {},
      wanted: new Set(),
      done: new Set(),
      asked: 0,
      resting: new Map(),
      isOnline: false,
    })
  // One that failed may be asked for again, and is still only one feed.
  desk.wanted.add(feed.id)
  desk.done.delete(feed.id)
  desk.visits.set(feed.id, visit)
  return visit
}

/**
 * Feeds are loaded side by side, but only one at a time is read, because more would hold up everything else for longer.
 * Why only one is stored at a time, see `storeArticles`.
 */
const oneByOne = <T>({ db }: System, part: 'read' | 'store', work: () => Promise<T>): Promise<T> =>
  inTurn({ db, userId: '' }, `feed ${part}`, work)

/**
 * Visits a feed and stores what is new. A failure is saved with the feed and shown to the reader. So this only throws
 * when nothing can be stored.
 */
async function visitNow(system: System, desk: Desk, feed: FeedRow): Promise<number> {
  const website = originOf(feed)
  if (restOf(system, desk, website) || (await isVisited(system, feed))) return 0
  const added = await visitWebsite(system, desk, feed, website)
  // The website may have asked for a rest while this visit was on its way.
  const until = restOf(system, desk, website)
  if (until) await letRest(system.db, desk, website, until)
  return added
}

/**
 * Whether someone else was there since this row was read. A phone that stood still for hours goes on with its old rows
 * after its background has visited the same feeds, and would take their articles for the ones of a first visit.
 */
const isVisited = async ({ db }: System, { id, fetched_at }: FeedRow) =>
  (await rowOf(db, id))?.fetched_at !== fetched_at

/** Until when a website has to be left alone. That may be long over when an iPhone stood still in the middle of a round. */
function restOf({ now }: System, { resting }: Desk, website: string): number {
  const until = resting.get(website) ?? 0
  return until > now() ? until : 0
}

/**
 * Whether the address that a feed moved to is gone, and not only away for a while. Its own address may show an old copy
 * by then, or belong to someone else, and going back there is for good. Failures alone say little, because someone may
 * check again and again, and days alone neither, because this device may have been off.
 */
const isGone = ({ failures, fetched_at }: FeedRow, time: number) =>
  failures >= 5 && time - (fetched_at ?? 0) > 3 * day

interface Attempt {
  /** When it was asked the last time. */
  begin: number
  isThere: boolean
  /** How long the website wants to be left alone. */
  rest: number
}

async function visitWebsite(
  system: System,
  desk: Desk,
  feed: FeedRow,
  website: string,
): Promise<number> {
  const { host, now } = system
  const answer: Attempt = { begin: now(), isThere: false, rest: 0 }
  try {
    if (isMail(feed.id)) return await takeMail(system, desk, feed.id)
    return await askWebsite(system, desk, feed, website, answer).catch((error) => {
      if (feed.fetch_url === feed.url || !isGone(feed, now()) || restOf(system, desk, website))
        throw error
      // Its own address may work again.
      const own = { ...feed, fetch_url: feed.url, etag: null, last_modified: null, print: readWith }
      return askWebsite(system, desk, own, originOf(own), answer).catch(() => {
        throw error
      })
    })
  } catch (error) {
    // The website did nothing wrong. The feed stays due, and the whole round fails, see `withPauses` in engine.ts.
    if (storageTrouble(error)) throw error
    const isSilent = feed.mail ? error instanceof NoServer : !answer.isThere && !isAtHome(feed.url)
    // Nothing is noted, so the feed is still due, and the next round asks again.
    if (isSilent && (await host.wasAway?.(answer.begin))) return 0
    await noteFailure(system, desk, feed, error, isSilent ? undefined : answer.rest)
    return 0
  }
}

/** `answer` is filled on the way, because it also counts when the visit fails. */
async function askWebsite(
  system: System,
  desk: Desk,
  feed: FeedRow,
  website: string,
  answer: Attempt,
): Promise<number> {
  const { db, http, now } = system
  const begin = now()
  const headers = wantsFeed(feed.fetch_url)
  if (feed.etag) headers['If-None-Match'] = feed.etag
  if (feed.last_modified) headers['If-Modified-Since'] = feed.last_modified
  const found = feed.fetched_at ? undefined : takePage(http, feed.fetch_url)
  const ask = () => http(feed.fetch_url, { headers })
  const askAgain = (error: unknown) => {
    // No website gets this long to answer. The iPhone stood still in between.
    if (now() - begin < 5 * minute) throw error
    answer.begin = now()
    return ask()
  }
  const response = found ?? (await ask().catch(askAgain))
  answer.isThere = true
  if (!isAtHome(feed.url)) desk.isOnline = true
  if (await isVisited(system, feed)) return 0
  // Many websites send the same file again instead of saying that nothing is new. What is taken from it also depends on
  // the days that articles are kept, and on this version of the app. The one of the parser stays in front.
  desk.round.keepDays ??= longestKeep(db)
  const print = response.ok
    ? readWith + hashId(`${userAgent} ${await desk.round.keepDays} ${response.text}`)
    : feed.print
  // A page without dates always counts as new, and an icon that was not found is looked for again.
  const isSame = response.ok && print === feed.print && feed.icon_url && !isPage(feed.url)
  if (response.status === 304 || isSame) {
    const [readers, times] = await Promise.all([readersOf(db, feed.id), timesOf(db, feed.id)])
    await db.batch([visitStatement(system, feed, response, { readers, times })])
    followHub(system, desk, feed)
    if (feed.error) system.emit({ type: 'changed', topics: ['feeds'] })
    return 0
  }
  answer.rest = askedToWait(response.headers, now())
  if (response.status === 429)
    await letRest(db, desk, website, now() + Math.max(answer.rest, hour / 4))
  if (!response.ok) throw new Error(sourceOf(feed.url)?.gone ?? statusText(response.status))
  // Links are relative to where the file really is. The mark of a page does not survive a redirect.
  const address = isPage(feed.url) ? response.url.replace(/#.*/, '') + pageMark : response.url
  const parsed = await oneByOne(system, 'read', () => readCalmly(response.text, address, now()))
  const isParserNew = !feed.print?.startsWith(readWith)
  return take(system, desk, { ...feed, print, isParserNew }, response, parsed)
}

const originOf = ({ fetch_url }: FeedRow) => /^\w+:\/\/[^/?#]*/.exec(fetch_url)?.[0] ?? fetch_url

/**
 * A website that is asked too often means all visits and not only this feed. The others wait too, and do not come back
 * all at once.
 */
async function letRest(db: Db, desk: Desk, website: string, until: number): Promise<void> {
  desk.resting.set(website, until)
  // Several visits may hear it at the same moment. An earlier error counts no more, because now we know what is wrong.
  await db.run(
    `UPDATE feeds SET rest_until = ?, next_fetch_at = max(next_fetch_at, ? + abs(random() % ${10 * minute})),
      error = iif(error IS NULL, NULL, ?) WHERE ifnull(rest_until, 0) < ? AND substr(fetch_url, 1, ?) = ?`,
    [until, until, tooFast, until - minute, website.length + 1, `${website}/`],
  )
}

/** Without a `rest`, the website gave no answer, and whether that counts is seen later. */
async function noteFailure(
  { db, now, emit }: System,
  desk: Desk,
  feed: FeedRow,
  error: unknown,
  rest: number | undefined,
) {
  const problem = explain(error)
  const isUnsure = problem === noWebsite && feed.error !== noWebsite
  if (isUnsure) desk.missing.push(feed.id)
  if (rest === undefined) desk.unanswered.set(feed.id, feed)
  await db.batch([
    {
      sql: 'UPDATE feeds SET error = ? WHERE id = ?',
      params: [isUnsure ? noAnswer : problem, feed.id],
    },
    ...(rest === undefined ? [] : [failureStatement(feed, now(), rest)]),
  ])
  emit({ type: 'changed', topics: ['feeds'] })
}

/**
 * `rest` is how long the website wants to be left alone. The visit does not count, so that the next one is still the
 * first where none worked yet. When a hub told something in the meantime, the website is probably back. After a good
 * visit since then, the failure is no longer worth anything.
 */
function failureStatement(feed: FeedRow, time: number, rest: number, longest = day): Statement {
  const failures = feed.failures + 1
  const wait = Math.max(rest, Math.min(longest, 15 * minute * 2 ** Math.min(failures, 7)))
  const until = time + Math.max(rest, 15 * minute)
  return {
    sql: `UPDATE feeds SET failures = ?, next_fetch_at = iif(told_at IS NOT ?, ?, ?), rest_until = ?
      WHERE id = ? AND fetched_at IS ?`,
    params: [failures, feed.told_at, until, time + wait, until, feed.id, feed.fetched_at],
  }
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
  feed: FeedRow & { isParserNew?: boolean },
  response: Answer,
  parsed: ParsedFeed,
): Promise<number> {
  const { db, now } = system
  const [found, readers, known] = await Promise.all([
    compareArticles(system, feed, parsed, desk.round),
    readersOf(db, feed.id),
    timesOf(db, feed.id),
  ])
  const times = [...found.fresh.map(({ publishedAt }) => publishedAt), ...known]
  const hub =
    feed.mail || !system.host.askHub
      ? undefined
      : hubOf(response.movedTo ?? feed.fetch_url, response.headers.get('link'), parsed.links)
  // An article without a date is from now when it is new here, and on a page always.
  const unknown = isPage(feed.url) ? now() : 0
  const dates = [...parsed.articles, ...found.fresh].map(
    (article) => article.publishedAt ?? unknown,
  )
  const latest = Math.max(feed.last_article_at ?? 0, ...dates) || null
  const listed = found.undated.length > 0 ? JSON.stringify(found.undated) : null
  const visited = { ...feed, last_article_at: latest, listed }
  const isDated = !isPage(feed.url) && parsed.articles.some(({ publishedAt }) => publishedAt)
  const { stored } = await oneByOne(system, 'store', () =>
    storeArticles(system, feed, found, desk.round, [
      ...(feed.fetched_at
        ? []
        : [
            // Without dates, only the top of the list counts as new. Pages have them at best for some articles.
            oldRead(now(), feed.id, undefined, isDated ? 7 : 0),
            ...forgetOldNames(readers, feed.id, parsed.title),
          ]),
      visitStatement(system, visited, response, { readers, times, parsed, found }),
      ...hubStatements(feed, hub),
    ]),
  )
  const added = await stored
  if (hub) followHub(system, desk, feed, hub)
  if (!feed.icon_url && !parsed.iconUrl && !feed.mail)
    desk.later.push(() => saveIcon(system, feed, parsed).catch(() => {}))
  // Rules may have raised an alert for one of them. And a feed that works again says so, also without news.
  if (added > 0 || feed.error)
    system.emit({ type: 'changed', topics: ['articles', 'feeds', 'notices'] })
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

/** When the newest articles of a feed came. */
const timesOf = async (db: Db, id: string): Promise<number[]> =>
  (
    await db.all<{ time: number }>(
      `SELECT published_at AS time FROM articles WHERE feed_id = ? ORDER BY published_at DESC LIMIT ${habit}`,
      [id],
    )
  ).map(({ time }) => time)

const hasHub = (feed: FeedRow, hub: Hub | undefined) =>
  feed.hub === (hub?.url ?? null) && feed.hub_topic === (hub?.topic ?? null)

/** What another hub promised is worth nothing here. */
const hubStatements = (feed: FeedRow, hub: Hub | undefined): Statement[] =>
  hasHub(feed, hub)
    ? []
    : [
        {
          sql: 'UPDATE feeds SET hub = ?, hub_topic = ?, hub_tries = 0, hub_until = NULL WHERE id = ?',
          params: [hub?.url ?? null, hub?.topic ?? null, feed.id],
        },
      ]

/** Asks the hub in time before its promise ends. One that does not answer is asked less and less often. */
function followHub({ host, now }: System, desk: Desk, feed: FeedRow, found?: Hub): void {
  const { hub: url, hub_topic: topic, hub_tries, hub_asked_at, hub_until } = feed
  const hub = found ?? (url && topic ? { url, topic } : undefined)
  if (!hub || !host.askHub || desk.asked >= 5) return
  // The first visit also looks for an icon, and such a host allows only so many requests in one go.
  if (host.visitsAtOnce && !feed.fetched_at) return
  const isNew = !hasHub(feed, hub)
  // Some websites name another one each time.
  const wait = 12 * hour * 2 ** (isNew ? 0 : Math.min(hub_tries, 6))
  const time = now()
  // Later times are from a clock that was ahead for a while. No hub promises more than ten days.
  if (hub_asked_at && hub_asked_at <= time && time - hub_asked_at < wait) return
  if (!isNew && hub_until && hub_until > time + 2 * day && hub_until < time + 11 * day) return
  desk.asked++
  desk.later.push(() => host.askHub?.(feed.id, hub).catch(() => {}) ?? Promise.resolve())
}

interface Visit {
  readers: Reader[]
  times: number[]
  parsed?: ParsedFeed
  found?: Found
}

function visitStatement(
  { host, now }: System,
  feed: FeedRow,
  { status, headers, movedTo }: Answer,
  { readers, times, parsed, found }: Visit,
): Statement {
  const time = now()
  const { ttl } = parsed ?? feed
  const etag = headers.get('etag')
  const modified = headers.get('last-modified')
  const { fresh = [], changed = [] } = found ?? {}
  // Hubs differ in whether they tell about corrections too.
  const hasNews = fresh.length > 0 || (isTold(feed, time) && changed.some(({ isEdit }) => isEdit))
  const foundAt = hasNews ? time : feed.found_at
  const pause = pauseAfter({
    times,
    now: time,
    // The reader who wants this feed most often decides.
    wish: Math.min(1440, ...readers.map(({ minutes }) => Number(minutes) || 0)),
    isServer: host.kind === 'server',
    isMail: Boolean(feed.mail),
    // Some send the whole file each time although they give it a mark. That shows when it brings nothing new.
    isLight: status === 304 || (fresh.length > 0 && Boolean(etag ?? modified)),
    // A day is often only what the program of the website has set, and "nothing new" costs a website next to nothing.
    rest: Math.max(Math.min(ttl ?? 0, status === 304 ? 60 : 1440), cachedFor(headers)),
    hearing: { ...feed, found_at: foundAt },
  })
  return {
    // What the hub tells during the visit may be too new for it.
    sql: `UPDATE feeds SET failures = 0, error = NULL, rest_until = NULL, first_at = iif(fetched_at IS NULL, ?, first_at), fetched_at = ?, next_fetch_at = iif(told_at IS NOT ?, ?, ?),
      found_at = ?, etag = ?, last_modified = ?, print = ?, listed = ?, ttl = ?,
      last_article_at = ?, fetch_url = ?, title = ?, site_url = ?, description = coalesce(?, description),
      icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang) WHERE id = ?`,
    params: [
      time,
      time,
      feed.told_at,
      time + minute,
      time + pause,
      foundAt,
      etag ?? feed.etag,
      modified ?? feed.last_modified,
      // The new address may change what links in the file mean.
      movedTo ? readWith : feed.print,
      feed.listed,
      ttl ?? null,
      feed.last_article_at,
      movedTo ?? feed.fetch_url,
      parsed?.title ?? feed.title,
      parsed?.siteUrl ?? feed.site_url,
      parsed?.description ?? null,
      parsed?.iconUrl ?? null,
      parsed?.lang ?? null,
      feed.id,
    ],
  }
}
