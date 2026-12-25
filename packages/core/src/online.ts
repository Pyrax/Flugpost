import type { System } from './context.ts'
import { chunk, type Db, first, marks } from './db.ts'
import { isPage, pageMark } from './feed/page.ts'
import { type Http, type HttpOptions, type HttpResponse, isAtHome, wantsFeed } from './http.ts'
import { troubleKey } from './settings.ts'

const day = 86_400_000
const glance: HttpOptions = { method: 'HEAD', onlyStart: true, maxBytes: 1000, timeout: 10_000 }

/** The feeds that got no answer because there was no network, until it is back. */
export const cutOff = new WeakMap<Db, Set<string>>()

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
  return sign && isThere(sign)
}

/**
 * Whether a page of the network comes instead of what is at an address. In a hotel, this lasts until one has signed in.
 * Until then, encrypted websites often give no answer at all, because no network can put its page in their place.
 */
export async function isHeldUp(system: System, url: string): Promise<boolean> {
  const asked = new Set([hostIn(url)])
  const sign = await askLast(system, asked)
  if (sign === undefined || sign === 'feed') return false
  return sign === 'page' || isNoneThere(system, asked)
}

export const signInFirst =
  'This network wants you to sign in first. Open any website in the browser to do so.'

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
  return feed !== undefined && isThere(await lookAt(http, feed))
}

/** A feed that can say whether the network is there. */
interface Witness {
  url: string
  fetch_url: string
}

/**
 * What comes where a feed was the last time. A web page in its place belongs to the network, see `isHeldUp`. A refusal
 * can be from either of them. When all are refused, it is the network.
 */
type Sign = 'feed' | 'page' | 'refused' | 'silent'

const isThere = (sign: Sign) => sign === 'feed' || sign === 'refused'

const isRefusal = ({ status }: HttpResponse) => status === 401 || status === 403 || status === 511

async function lookAt(http: Http, { url, fetch_url }: Witness): Promise<Sign> {
  // Asked like at any other visit. Open RSS has a page for everyone else.
  const look = { ...glance, headers: wantsFeed(fetch_url) }
  try {
    const start = await http(fetch_url, look)
    const isHtml = start.ok && !isPage(url) && start.headers.get('content-type')?.includes('html')
    if (!isHtml && !isRefusal(start)) return 'feed'
    // Some websites call their feeds that too, and some only refuse this short question.
    const whole = await http(fetch_url, { ...look, method: 'GET' })
    if (isRefusal(whole)) return 'refused'
    return whole.ok && !isPage(url) && isWebPage(whole.text) ? 'page' : 'feed'
  } catch {
    return 'silent'
  }
}

/** Each comment ends at its first end. Otherwise a page that begins with some dozens of them would take forever. */
export const isWebPage = (text: string) =>
  /^\s*(<!--((?!-->).)*-->\s*)*<(!doctype )?html/is.test(text)

/**
 * After a round without a network, the feeds wait for some minutes, and so does what needs an AI or another service.
 * One small question tells whether the network is back, and then everything is due at once.
 */
export async function lookForNetwork(system: System): Promise<void> {
  const { db, now } = system
  const put = cutOff.get(db)
  if (!put || !((await isOnline(system, new Set())) ?? (await isAnyThere(system)))) return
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

export const hostIn = (url: string) => (URL.canParse(url) ? new URL(url).host : undefined)
