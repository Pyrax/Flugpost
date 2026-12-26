import { type System, UserError } from './context.ts'
import { chunk, type Db, first, marks } from './db.ts'
import { isPage, pageMark } from './feed/page.ts'
import { type Http, type HttpOptions, isAtHome, isUntrusted, wantsFeed } from './http.ts'
import { troubleKey } from './settings.ts'

const day = 86_400_000
const glance: HttpOptions = { method: 'HEAD', onlyStart: true, maxBytes: 1000, timeout: 10_000 }

/** The feeds that got no answer because there was no network, until it is back. */
export const cutOff = new WeakMap<Db, Set<string>>()

/** When the network came back the last time, or the app was started. What had failed before that is due again. */
export const onlineSince = new WeakMap<Db, number>()

/** How many answers have come from the internet. Whoever still waits for one sees that there is a network. */
const answers = new WeakMap<Db, number>()
const countAnswers = (db: Db) => answers.get(db) ?? 0
export const noteAnswer = (db: Db) => void answers.set(db, countAnswers(db) + 1)

/**
 * Whether the network is still there after some websites, or a mail server, gave no answer. They may be gone, or this
 * device is offline. So the website that answered last is asked, unless it is one of them. Nobody can say it where
 * nothing has ever answered.
 */
export async function isOnline(
  system: System,
  silent: Set<string | undefined>,
): Promise<boolean | undefined> {
  const sign = await askLast(system, silent)
  if (sign === 'feed') noteAnswer(system.db)
  return sign && sign === 'feed'
}

/**
 * Whether a page of the network comes instead of what is at an address. In a hotel, this lasts until one has signed in.
 * Until then, encrypted websites often give no answer at all, because no network can put its page in their place.
 */
export async function isHeldUp(system: System, url: string): Promise<boolean> {
  const asked = new Set([hostIn(url)])
  const sign = await askLast(system, asked)
  return sign === 'page' || (sign === 'silent' && (await isNoneThere(system, asked)))
}

export const signInFirst =
  'This network wants you to sign in first. Open any website in the browser to do so.'

const offline = {
  device: 'This device is offline. Your feeds load again as soon as it is back online.',
  server:
    'Your server has no connection to the internet. Your feeds load again as soon as it is back online.',
}

/** The part of an address that belongs to one website, or less, such as "co.uk". */
const siteIn = (url: string) => hostIn(url)?.split('.').slice(-2).join('.')

/**
 * What to tell someone who waits for `visits` when the network is to blame, and null when it is not. Each website can
 * take 20 seconds until it counts as silent, so after a moment without any answer some others are asked. Undefined when
 * nobody can say it, such as when nothing was asked and so nothing has failed.
 */
export async function troubleDuring(
  system: System,
  visits: Promise<unknown>,
  hasFailed: () => Promise<boolean>,
): Promise<string | null | undefined> {
  const { db, http, host } = system
  const before = countAnswers(db)
  const isDone = await Promise.race([
    visits.then(
      () => true,
      () => true,
    ),
    new Promise<false>((done) => setTimeout(done, 3000, false)),
  ])
  if (countAnswers(db) > before) return null
  if (isDone && !(await hasFailed())) return undefined
  const others = await latestOf(system)
  const [first] = others
  // One alone may be gone itself.
  if (!first || others.length < 2) return undefined
  const [sign, ...signs] = await Promise.all([
    askInTheOpen(http, new URL(first.fetch_url).hostname),
    ...others.map((row) => lookAt(http, row, 6000)),
  ])
  if (countAnswers(db) > before || signs.includes('feed')) return null
  if (signs.includes('page') || sign === 'page') return signInFirst
  return sign && offline[host.kind === 'server' ? 'server' : 'device']
}

/** Three websites that have answered last. A feed that had failed for days by then says nothing about the network. */
async function latestOf({ db, now }: System): Promise<Witness[]> {
  const rows = await db.all<Witness & { fetched_at: number }>(
    `SELECT url, fetch_url, fetched_at FROM feeds WHERE mail IS NULL AND fetched_at <= ? AND url NOT LIKE '%${pageMark}'
      ORDER BY fetched_at DESC LIMIT 200`,
    [now()],
  )
  const known = rows.filter((row) => !isAtHome(row.fetch_url))
  const recent = known.filter((row) => row.fetched_at > (known[0]?.fetched_at ?? 0) - 2 * day)
  const sites = Map.groupBy(recent, (row) => siteIn(row.fetch_url))
  return [...sites.values()].flatMap(([row]) => row ?? []).slice(0, 3)
}

/**
 * No network can put its page in the place of an encrypted website, so in a hotel most of them just give no answer. But
 * its page comes when one of them is asked without encryption. Undefined when something else is wrong, such as the clock.
 */
async function askInTheOpen(http: Http, host: string): Promise<Sign | undefined> {
  try {
    const { url } = await http(`http://${host}/`, { ...glance, timeout: 6000 })
    // The website itself leads to its encrypted page.
    return url.startsWith('https:') && siteIn(url) === siteIn(`https://${host}`)
      ? undefined
      : 'page'
  } catch (error) {
    // Many networks lead to an address of their own.
    if (error instanceof UserError) return 'page'
    return isUntrusted(error) ? undefined : 'silent'
  }
}

async function askLast(
  { db, http, now }: System,
  silent: Set<string | undefined>,
): Promise<Sign | undefined> {
  // Pages come last, because a page of the network looks like any other, see `isHeldUp`.
  const rows = await db.all<Witness>(
    `SELECT url, fetch_url FROM feeds WHERE mail IS NULL AND fetched_at > ? AND fetched_at <= ?
      ORDER BY url LIKE '%${pageMark}', fetched_at DESC LIMIT 200`,
    [now() - 2 * day, now()],
  )
  const known = rows.filter((row) => !isAtHome(row.fetch_url))
  const other = known.find((row) => !silent.has(hostIn(row.fetch_url)))
  if (other) return lookAt(http, other)
  // When several that worked lately are silent at once, it is hardly their fault.
  return known.length > 0 && silent.size > 1 ? 'silent' : undefined
}

/**
 * Whether the network is gone in the middle of a round, where several `silent` websites had answered the last time. So
 * some others are asked at the same moment. More than one, because many blogs share the same provider.
 */
export async function isNoneThere(
  { db, http }: System,
  silent: Set<string | undefined>,
): Promise<boolean> {
  const rows = await db.all<Witness>(
    `SELECT url, fetch_url FROM feeds WHERE mail IS NULL AND fetched_at IS NOT NULL AND url NOT LIKE '%${pageMark}'
      ORDER BY random() LIMIT 50`,
  )
  const others = rows
    .filter(({ fetch_url: url }) => !isAtHome(url) && !silent.has(hostIn(url)))
    .slice(0, 5)
  const signs = await Promise.all(others.map((row) => lookAt(http, row)))
  return signs.length > 0 && !signs.includes('feed')
}

/**
 * After a first start without a network, no website is known that works. So any of those that gave no answer is asked,
 * and another one the next time.
 */
async function isAnyThere({ db, http }: System): Promise<boolean> {
  const feed = await first<Witness>(
    db,
    'SELECT url, fetch_url FROM feeds WHERE mail IS NULL AND error IS NOT NULL ORDER BY random() LIMIT 1',
  )
  return feed !== undefined && (await lookAt(http, feed)) === 'feed'
}

/** A feed that can say whether the network is there. */
interface Witness {
  url: string
  fetch_url: string
}

/** What comes where a feed was the last time. A web page in its place belongs to the network, see `isHeldUp`. */
type Sign = 'feed' | 'page' | 'silent'

async function lookAt(
  http: Http,
  { url, fetch_url }: Witness,
  timeout = glance.timeout,
): Promise<Sign> {
  // Asked like at any other visit. Open RSS has a page for everyone else.
  const look = { ...glance, timeout, headers: wantsFeed(fetch_url) }
  try {
    const { ok, headers } = await http(fetch_url, look)
    if (!ok || isPage(url) || !headers.get('content-type')?.includes('html')) return 'feed'
    // Some websites call their feeds that too.
    const { text } = await http(fetch_url, { ...look, method: 'GET' })
    return isWebPage(text) ? 'page' : 'feed'
  } catch {
    return 'silent'
  }
}

/**
 * Each comment ends at its first end. Otherwise a page that begins with some dozens of them would take forever. One of
 * several megabytes would be too much as well.
 */
export const isWebPage = (text: string) =>
  /^\s*(<!--((?!-->).)*-->\s*)*<(!doctype )?html/is.test(text.slice(0, 100_000))

/**
 * After a round without a network, the feeds wait for some minutes, and so does what needs an AI or another service.
 * One small question tells whether the network is back, and then everything is due at once. Tells whether that is so.
 */
export async function lookForNetwork(system: System): Promise<boolean> {
  const { db, now } = system
  const put = cutOff.get(db)
  if (!put || !((await isOnline(system, new Set())) ?? (await isAnyThere(system)))) return false
  cutOff.delete(db)
  onlineSince.set(db, now())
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
  return true
}

export const hostIn = (url: string) => (URL.canParse(url) ? new URL(url).host : undefined)
