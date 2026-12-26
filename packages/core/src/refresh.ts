import { sideBySide } from './breathe.ts'
import type { System } from './context.ts'
import { type Db, first, type Statement, storageTrouble } from './db.ts'
import { isChallenge, noRobots } from './feed/challenge.ts'
import { explain, noAnswer, noWebsite, statusText, tooFast } from './feed/health.ts'
import { type Hub, hasHub, hubOf, hubStatements } from './feed/hub.ts'
import { takePage } from './feed/kept.ts'
import { isPage, pageMark, readCalmly } from './feed/page.ts'
import { type ParsedFeed, readWith } from './feed/parse.ts'
import { sourceOf } from './feed/sources.ts'
import { isAtHome, isOpenRss, ShutOutError, userAgent, wantsFeed } from './http.ts'
import { saveIcon } from './icons.ts'
import { hashId } from './id.ts'
import { openPost, type Post } from './mail/post.ts'
import { isMail } from './mail/privacy.ts'
import { visitMail } from './mail/visit.ts'
import { NoServer } from './mail/wire.ts'
import { cutOff, isHeldUp, noteAnswer } from './online.ts'
import type { KnownPast } from './past.ts'
import { longestKeep } from './prune.ts'
import { forgetOldNames, oldRead, type Reader, readersOf } from './readers.ts'
import { askedToWait, habit } from './rhythm.ts'
import {
  failureStatement,
  isCutOff,
  judge,
  noteShutOut,
  parallel,
  type Silence,
} from './silence.ts'
import { compareArticles, type Round, storeArticles } from './storing.ts'
import { inTurn, storeInTurn } from './turns.ts'
import { type Answer, type FeedRow, takenStatement, visitStatement } from './visits.ts'
import { untilWifiEnds, waitsForWifi } from './wifi.ts'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

/** What is under way in one database. */
interface Desk extends Silence {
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
  /** Feeds that were asked for since nothing was under way, and those of them that were visited. */
  wanted: Set<string>
  done: Set<string>
  users: number
  /** How many of them somebody waits for. Several work on the same visits, so these have to say what went wrong. */
  askers: number
  /** Its visits still wait for a network that is gone, see `giveUp`. */
  isLost?: boolean
}

const desks = new WeakMap<Db, Desk>()

async function atDesk<T>(system: System, work: (desk: Desk) => Promise<T>): Promise<T> {
  const { db, host, now } = system
  const last = desks.get(db)
  const desk: Desk = (!last?.isLost && last) || {
    visits: new Map(),
    round: {},
    post: openPost(host, now),
    later: [],
    asked: 0,
    resting: new Map(),
    isOnline: false,
    missing: new Map(),
    unanswered: new Map(),
    silence: 0,
    wanted: new Set(),
    done: new Set(),
    users: 0,
    askers: 0,
  }
  const asks = system.isUnasked ? 0 : 1
  desks.set(db, desk)
  desk.users++
  desk.askers += asks
  try {
    const result = await work(desk)
    if (isInUse(db, desk) && (desk.unanswered.size > 0 || desk.missing.size > 0))
      await judge(system, desk)
    await sideBySide(desk.later, parallel)
    return result
  } finally {
    desk.askers -= asks
    if (--desk.users === 0) {
      if (isInUse(db, desk)) desks.delete(db)
      desk.post.close()
    }
  }
}

const isInUse = (db: Db, desk: Desk) => desks.get(db) === desk

/**
 * For someone who was told that the network is gone. What is under way may still wait for it when it is long back, so
 * the next one who asks begins anew. Until then, the visits go on, and after that they change nothing any more.
 */
export function giveUp({ db }: System): void {
  const desk = desks.get(db)
  if (desk) desk.isLost = true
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
  const waits = untilWifiEnds(system)
  if (await waits()) {
    await acquit(system, due)
    return 0
  }
  return atDesk(system, async (desk) => {
    let added = 0
    const visitAll = (feeds: FeedRow[], workers: number, rest = 0) => {
      const visits = feeds.map((feed) => {
        const visit = visitOf(system, desk, feed)
        return async () => {
          if (await waits()) return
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
 * Someone checked these feeds without a network. The next visit would say that nothing is wrong with them, but now it
 * waits for Wi-Fi, and until then nobody should read that their websites cannot be reached.
 */
async function acquit({ db, emit }: System, due: FeedRow[]): Promise<void> {
  // While someone waits for their feeds, nobody knows yet which of them are to blame, see `judge`.
  const isCleared = !desks.has(db) && due.some((feed) => feed.error === noAnswer && !feed.failures)
  if (!isCleared) return
  await db.run('UPDATE feeds SET error = NULL WHERE error = ? AND failures = 0', [noAnswer])
  emit({ type: 'changed', topics: ['feeds'] })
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

/** Feeds are loaded side by side, but only one at a time is read, because more would hold up everything else for longer. */
const readInTurn = <T>({ db }: System, work: () => Promise<T>): Promise<T> =>
  inTurn({ db, userId: '' }, 'read', work)

/**
 * Visits a feed and stores what is new. A failure is saved with the feed and shown to the reader. So this only throws
 * when nothing can be stored.
 */
async function visitNow(system: System, desk: Desk, feed: FeedRow): Promise<number> {
  const website = originOf(feed)
  if (restOf(system, desk, website) || (await isVisited(system, desk, feed))) return 0
  if (!isAtHome(feed.url) && (await isCutOff(system, desk))) {
    desk.unanswered.set(feed.id, feed)
    return 0
  }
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
const isVisited = async ({ db }: System, desk: Desk, { id, fetched_at }: FeedRow) =>
  !isInUse(db, desk) || (await rowOf(db, id))?.fetched_at !== fetched_at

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
  /** What came is not the feed. In a hotel, a page of the network comes instead of every website. */
  isOther: boolean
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
  const answer: Attempt = { begin: now(), isThere: false, isOther: false, rest: 0 }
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
    if (!isInUse(system.db, desk)) return 0
    if (error instanceof ShutOutError) {
      noteOnline(system, desk)
      await noteShutOut(system, feed, error)
      return 0
    }
    const isSilent = feed.mail ? error instanceof NoServer : !answer.isThere && !isAtHome(feed.url)
    const isOver = async () =>
      (await host.wasAway?.(answer.begin)) || (desk.askers === 0 && (await waitsForWifi(system)))
    // Nothing is noted, so the feed is still due, and the next round asks again.
    if (isSilent && (await isOver())) return 0
    await noteFailure(system, desk, feed, error, isSilent ? undefined : answer.rest, answer.isOther)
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
  // An update may read the same file in another way. That is found out now, and not with the next change of the website,
  // which would then go unnoticed.
  const isParserNew = !feed.print?.startsWith(readWith)
  if (feed.etag && !isParserNew) headers['If-None-Match'] = feed.etag
  if (feed.last_modified && !isParserNew) headers['If-Modified-Since'] = feed.last_modified
  const found = feed.fetched_at ? undefined : takePage(http, feed.fetch_url)
  const ask = () => http(feed.fetch_url, { headers })
  const askAgain = (error: unknown) => {
    // No website gets this long to answer. The iPhone stood still in between.
    if (now() - begin < 5 * minute) throw error
    answer.begin = now()
    return ask()
  }
  const response = found ?? (await ask().catch(askAgain))
  const arrive = (isThere: boolean) => {
    answer.isThere = isThere
    answer.isOther = !isThere
    if (!isThere || isAtHome(feed.url)) return
    noteOnline(system, desk)
  }
  if (await isVisited(system, desk, feed)) return 0
  // Many websites send the same file again instead of saying that nothing is new. What is taken from it also depends on
  // the days that articles are kept, and on this version of the app. The one of the parser stays in front.
  desk.round.keepDays ??= longestKeep(db)
  const print = response.ok
    ? readWith + hashId(`${userAgent} ${await desk.round.keepDays} ${response.text}`)
    : feed.print
  // A page without dates always counts as new, and an icon that was not found is looked for again.
  const isSame = response.ok && print === feed.print && feed.icon_url && !isPage(feed.url)
  arrive(!response.ok || Boolean(isSame))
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
  const reading = readInTurn(system, () => readCalmly(response.text, address, now()))
  const parsed = await reading.catch((error) => {
    throw isChallenge(response) ? new Error(noRobots()) : error
  })
  // Of a page that is read for its links, only its name tells whether it is another one.
  const isRenamed = isPage(feed.url) && parsed.title !== feed.title
  if (isRenamed && (await isHeldUp(system, feed.fetch_url))) throw new Error(noAnswer)
  arrive(true)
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

function noteOnline({ db }: System, desk: Desk): void {
  noteAnswer(db)
  desk.isOnline = true
  desk.silence = 0
}

/** Without a `rest`, the website gave no answer, and whether that counts is seen later. */
async function noteFailure(
  { db, now, emit }: System,
  desk: Desk,
  feed: FeedRow,
  error: unknown,
  rest: number | undefined,
  isOther: boolean,
) {
  const problem = explain(error)
  const isNew = isOther && rest === undefined && feed.failures === 0
  const isUnsure = (problem === noWebsite || isNew) && feed.error !== problem
  if (isUnsure) desk.missing.set(feed.id, problem)
  if (rest === undefined) {
    desk.unanswered.set(feed.id, feed)
    if (feed.failures === 0) desk.silence++
  }
  await db.batch([
    {
      sql: 'UPDATE feeds SET error = ? WHERE id = ?',
      params: [isUnsure ? noAnswer : problem, feed.id],
    },
    ...(rest === undefined ? [] : [failureStatement(feed, now(), rest)]),
  ])
  emit({ type: 'changed', topics: ['feeds'] })
}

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
  const { stored } = await storeInTurn(db, () =>
    storeArticles(system, feed, found, desk.round, [
      ...firstStatements(system, feed, parsed, readers),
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

/** What another device has read of a feed, and when it visited it last. */
export interface Elsewhere {
  parsed: ParsedFeed
  readAt: number
  past?: KnownPast
}

/**
 * Takes what another device has read, see newsfiles/take.ts. Its website is visited first when nobody has done that yet,
 * because a first visit knows best which articles are old. Also returns the addresses of the feeds that are here.
 */
export const takeFeeds = (
  system: System,
  feeds: Map<string, Elsewhere>,
): Promise<{ added: number; addresses: Map<string, string> }> =>
  atDesk(system, async (desk) => {
    const { db, now } = system
    const addresses = new Map<string, string>()
    let added = 0
    for (const [id, elsewhere] of feeds) {
      const known = await rowOf(db, id)
      if (known && !known.fetched_at && known.next_fetch_at <= now())
        await visitOf(system, desk, known)()
      for (let other = desk.visits.get(id); other; other = desk.visits.get(id)) await other()
      const feed = await rowOf(db, id)
      if (!feed) continue
      addresses.set(id, feed.url)
      const work = takeOver(system, desk, feed, elsewhere)
      desk.visits.set(id, () => work.catch(() => 0))
      added += await work.finally(() => desk.visits.delete(id))
    }
    return { added, addresses }
  })

/** When the website is visited from here, and what it said the last time, stays as it is. */
async function takeOver(
  system: System,
  desk: Desk,
  feed: FeedRow,
  { parsed, readAt, past }: Elsewhere,
): Promise<number> {
  const { db } = system
  const target = { ...feed, past }
  const [found, readers] = await Promise.all([
    compareArticles(system, target, parsed, desk.round),
    readersOf(db, feed.id),
  ])
  // This device may have read a newer text since. Then only what it does not have yet, or only as a bookmark, counts.
  const isLater = readAt > (feed.fetched_at ?? 0)
  const wanted = isLater
    ? found
    : {
        ...found,
        changed: found.changed.filter(({ old }) => old.isCopy),
        redated: [],
        versions: [],
      }
  const { stored } = await storeInTurn(db, () =>
    storeArticles(system, target, wanted, desk.round, [
      ...firstStatements(system, target, parsed, readers),
      takenStatement(system, feed, { parsed, readAt, isLater, hasNews: found.fresh.length > 0 }),
    ]),
  )
  return stored
}

/** Of what a first visit brings, most counts as read. */
function firstStatements(
  { now }: System,
  { id, url, fetched_at, past }: FeedRow & { past?: KnownPast },
  { title, articles }: ParsedFeed,
  readers: Reader[],
): Statement[] {
  if (fetched_at) return []
  if (past) return forgetOldNames(readers, id, title)
  const isDated = !isPage(url) && articles.some(({ publishedAt }) => publishedAt)
  // Without dates, only the top of the list counts as new. Pages have them at best for some articles.
  return [oldRead(now(), id, undefined, isDated ? 7 : 0), ...forgetOldNames(readers, id, title)]
}

/** When the newest articles of a feed came. */
const timesOf = async (db: Db, id: string): Promise<number[]> =>
  (
    await db.all<{ time: number }>(
      `SELECT published_at AS time FROM articles WHERE feed_id = ? ORDER BY published_at DESC LIMIT ${habit}`,
      [id],
    )
  ).map(({ time }) => time)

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
