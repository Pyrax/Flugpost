import type { System } from './context.ts'
import { runAll, type Statement } from './db.ts'
import { explain, noAnswer } from './feed/health.ts'
import { isFed } from './newsfiles/names.ts'
import { cutOff, hostIn, isNoneThere, isOnline } from './online.ts'

const minute = 60_000
const day = 24 * 60 * minute

/** How many websites are asked at the same time. */
export const parallel = 6

interface Silent {
  id: string
  fetch_url: string
  failures: number
  fetched_at: number | null
  told_at: number | null
}

/** What a round knows about websites that gave no answer. */
export interface Silence {
  /** Whether any website has answered, what is wrong with a feed if others do, and all without an answer, see `judge`. */
  isOnline: boolean
  missing: Map<string, string>
  unanswered: Map<string, Silent>
  /** How many websites in a row were silent that had answered the last time, and whether the network is gone. */
  silence: number
  isCut?: Promise<boolean>
}

/**
 * A device without a network is no fault of the feeds, so they do not have to wait for hours once it is back. The
 * network can also end in the middle of a round, for example because someone left the app on Android. The feeds stay due
 * until this is known, because Android may end the round before that.
 */
export async function judge(system: System, desk: Silence): Promise<void> {
  const { db, now, emit } = system
  const silent = [...desk.unanswered.values()]
  const missing = [...desk.missing]
  const { isCut } = desk
  desk.missing.clear()
  desk.unanswered.clear()
  Object.assign(desk, { silence: 0, isCut: undefined })
  // Read before the question, because the next round may begin meanwhile.
  const hasAnswer = desk.isOnline
  const websites = new Set(silent.map((feed) => hostIn(feed.fetch_url)))
  const isThere = (await isCut)
    ? false
    : silent.length > 0
      ? await isOnline(system, websites)
      : undefined
  // Where nothing has ever answered, nobody can say it. But a feed that fails again is probably to blame itself.
  const isUnsure = isThere === undefined && !hasAnswer
  const cut = silent.filter(({ failures }) => isThere === false || (isUnsure && failures === 0))
  if (cut.length > 0)
    cutOff.set(db, new Set([...(cutOff.get(db) ?? []), ...cut.map(({ id }) => id)]))
  const longest = isThere || hasAnswer ? day : 30 * minute
  await runAll(
    db,
    silent.map((feed) =>
      isThere === false
        ? {
            sql: 'UPDATE feeds SET next_fetch_at = ?, error = ifnull(error, ?) WHERE id = ? AND fetched_at IS ?',
            params: [now() + 5 * minute, noAnswer, feed.id, feed.fetched_at],
          }
        : failureStatement(feed, now(), 0, longest),
    ),
  )
  if (isThere === false) emit({ type: 'changed', topics: ['feeds'] })
  // Someone who is offline finds no website at all. One that is missing while others answer is really not there.
  if (missing.length === 0 || !(isThere ?? hasAnswer)) return
  await runAll(
    db,
    missing.map(([id, problem]) => ({
      sql: 'UPDATE feeds SET error = ? WHERE error = ? AND id = ?',
      params: [problem, noAnswer, id],
    })),
  )
  emit({ type: 'changed', topics: ['feeds'] })
}

/**
 * Whether the network seems to be gone. Each website can take 20 seconds until it counts as silent, so nobody waits for
 * all the others then. They come together with the ones that gave no answer.
 */
export async function isCutOff(system: System, desk: Silence): Promise<boolean> {
  if (desk.silence < parallel) return false
  const websites = [...desk.unanswered.values()].map(({ fetch_url }) => hostIn(fetch_url))
  desk.isCut ??= isNoneThere(system, new Set(websites))
  if (await desk.isCut) return true
  Object.assign(desk, { silence: 0, isCut: undefined })
  return false
}

/**
 * `rest` is how long the website wants to be left alone. The visit does not count, so that the next one is still the
 * first where none worked yet. When a hub told something in the meantime, the website is probably back. After a good
 * visit since then, the failure is no longer worth anything.
 */
export function failureStatement(
  feed: Silent,
  time: number,
  rest: number,
  longest = day,
): Statement {
  const failures = feed.failures + 1
  const wait = Math.max(rest, Math.min(longest, 15 * minute * 2 ** Math.min(failures, 7)))
  const until = time + Math.max(rest, 15 * minute)
  return {
    sql: `UPDATE feeds SET failures = ?, next_fetch_at = iif(told_at IS NOT ?, ?, ?), rest_until = ?
      WHERE id = ? AND fetched_at IS ?`,
    params: [failures, feed.told_at, until, time + wait, until, feed.id, feed.fetched_at],
  }
}

/**
 * A page in a browser may not read this feed, and asks again only once a day. It is in order as long as another device
 * of the person reads it and leaves its articles in their storage, see newsfiles/names.ts.
 */
export async function noteShutOut(
  { db, now, emit }: System,
  { id }: Pick<Silent, 'id'>,
  error: unknown,
): Promise<void> {
  await db.run(
    `UPDATE feeds SET error = iif(${isFed}, nullif(error, ?), ?), failures = 0, next_fetch_at = ? WHERE id = ?`,
    [now(), id, explain(error), explain(error), now() + day, id],
  )
  emit({ type: 'changed', topics: ['feeds'] })
}
