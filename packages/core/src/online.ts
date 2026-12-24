import type { System } from './context.ts'
import { type HttpOptions, isAtHome } from './http.ts'

const day = 86_400_000
const glance: HttpOptions = { method: 'HEAD', onlyStart: true, maxBytes: 1000, timeout: 10_000 }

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
  if (other)
    return http(other, glance).then(
      () => true,
      () => false,
    )
  // When several that worked lately are silent at once, it is hardly their fault.
  return addresses.length > 0 && silent.size > 1 ? false : undefined
}

export const hostIn = (url: string) => (URL.canParse(url) ? new URL(url).host : undefined)
