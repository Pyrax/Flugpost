const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

/** From this many of its newest articles we know the habits of a feed. */
export const habit = 20

/** Articles this close to each other come together, and one visit finds them all. */
const together = 5 * minute
/** What counts as the same time of day, before and after. */
const around = 2 * hour

/**
 * Minutes until the next look at a feed, from the times of its newest articles. A feed that sends four times as much is
 * visited twice as often: with this square root, a given number of visits finds all articles the soonest. Most visits
 * come at the time of day when the feed usually has something new.
 */
export function rhythmOf(times: number[], now: number): number {
  const newest = times.toSorted((a, b) => b - a).slice(0, habit)
  const arrivals: number[] = []
  for (const time of newest.toReversed())
    if (time - (arrivals.at(-1) ?? 0) > together) arrivals.push(time)
  const [oldest] = arrivals
  if (oldest === undefined) return longest
  const days = Math.max(1, (now - oldest) / day)
  const soon = now + 15 * minute
  const near = arrivals.filter((time) => {
    const apart = Math.abs(soon - time) % day
    return Math.min(apart, day - apart) <= around
  })
  const perDay = arrivals.length / days
  const perDayAsNow = (near.length / days) * (day / (2 * around))
  const pause = 0.7 / Math.sqrt((0.4 * perDay + 0.6 * perDayAsNow) / 1440)
  // Whoever was silent for two months hardly comes back within the next hours.
  const silence = (now - (newest[0] ?? 0)) / minute
  return Math.min(longest, Math.max(pause, silence / 240))
}

const longest = 12 * 60

/** How well the hub of a feed tells us about news, see feed/hub.ts. */
export interface Hearing {
  /** Until when the hub promised to do so. */
  hub_until: number | null
  /** When it last told us something. */
  told_at: number | null
  /** When a visit last found something new. */
  found_at: number | null
}

/** Whether a visit comes because the hub has just told something. */
export const isTold = ({ told_at }: Pick<Hearing, 'told_at'>, now: number): boolean =>
  // The clock may have been ahead at that time.
  Math.abs(now - (told_at ?? 0)) < 30 * minute

export interface Visited {
  /** When the newest articles came. */
  times: number[]
  now: number
  /** The shortest pause in minutes that a reader chose, or 0 when Flugpost decides. */
  wish: number
  isServer: boolean
  isMail: boolean
  /** The website says "nothing new" without sending the whole file again. */
  isLight: boolean
  /** Minutes that the website asks us to wait. */
  rest: number
  hearing: Hearing
}

/** Milliseconds until the next visit. */
export function pauseAfter(visited: Visited): number {
  const { times, now, wish, isServer, isMail, isLight, rest, hearing } = visited
  const told = hearing.told_at ?? 0
  const found = hearing.found_at ?? 0
  if (isTold(hearing, now)) {
    // A website can show an old copy for a while after its hub told the news. So we ask again after 1, 2, 4, 8 and 16
    // minutes. A visit can also have been faster than the hub.
    if (found < told - 10 * minute) return Math.max(minute, now - told)
    // Something else may have come during this visit.
    if (now - told < 2 * minute) return 5 * minute
  }
  // Without a server, the battery and the data of a phone count more than some minutes.
  const least = wish || (isServer ? (isLight || isMail ? 5 : 15) : 30)
  // Mail servers are there for being asked often, and one visit serves all feeds of a mailbox.
  const own = isMail ? 0 : rhythmOf(times, now)
  // A hub that told the last news saves most visits. Some remain, in case it falls silent.
  const hears = (hearing.hub_until ?? 0) > now && told > 0 && found - told < hour
  return Math.max(least, own, rest, hears ? 60 : 0) * minute
}

type Headers = { get(name: string): string | null }

/** Minutes for which a website says that its answer stays the same. */
export function cachedFor(headers: Headers): number {
  const control = headers.get('cache-control')
  const age = /(?:^|[\s,])max-age=(\d+)/i.exec(control ?? '')?.[1]
  const seconds = age
    ? Number(age) - (Number(headers.get('age')) || 0)
    : control
      ? 0
      : (Date.parse(headers.get('expires') ?? '') - Date.parse(headers.get('date') ?? '')) / 1000
  // More than an hour is mostly a rule for all files of a website, and nobody thought of its feed.
  return Math.min(60, Math.max(0, seconds / 60 || 0))
}

/** Milliseconds that a website wants us to stay away for, after an error. */
export function askedToWait(headers: Headers, now: number): number {
  const value = headers.get('retry-after') ?? ''
  const wait = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - now
  return Math.min(day, Math.max(0, wait || 0))
}
