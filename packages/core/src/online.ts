import type { System } from './context.ts'
import { chunk, type Db, first, marks } from './db.ts'
import { type Http, type HttpOptions, isAtHome } from './http.ts'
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
  { db, http, now }: System,
  silent: Set<string | undefined>,
): Promise<boolean | undefined> {
  const rows = await db.all<{ fetch_url: string }>(
    `SELECT fetch_url FROM feeds WHERE mail IS NULL AND fetched_at > ? AND fetched_at <= ?
      ORDER BY fetched_at DESC LIMIT 200`,
    [now() - 2 * day, now()],
  )
  const addresses = rows.map((row) => row.fetch_url).filter((url) => !isAtHome(url))
  const other = addresses.find((url) => !silent.has(hostIn(url)))
  if (other) return answers(http, other)
  // When several that worked lately are silent at once, it is hardly their fault.
  return addresses.length > 0 && silent.size > 1 ? false : undefined
}

/**
 * After a first start without a network, no website is known that works. So any of those that gave no answer is asked,
 * and another one the next time.
 */
async function isAnyThere({ db, http }: System): Promise<boolean> {
  const feed = await first<{ fetch_url: string }>(
    db,
    'SELECT fetch_url FROM feeds WHERE mail IS NULL AND error IS NOT NULL ORDER BY random() LIMIT 1',
  )
  return feed ? answers(http, feed.fetch_url) : false
}

const answers = (http: Http, url: string): Promise<boolean> =>
  http(url, glance).then(
    () => true,
    () => false,
  )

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
