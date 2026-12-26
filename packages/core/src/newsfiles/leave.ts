import { FullError } from '../clouds/index.ts'
import type { SharedFile } from '../clouds/types.ts'
import { inFolder } from '../connecting.ts'
import type { Context } from '../context.ts'
import type { Value } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { hashId } from '../id.ts'
import { isNoMail } from '../mail/privacy.ts'
import { deviceId } from '../places.ts'
import { waitsForWifi } from '../wifi.ts'
import {
  day,
  hour,
  isForgotten,
  isOld,
  isWhole,
  isWithin,
  newsDays,
  noteNews,
  type Piece,
  pieceName,
  readNames,
  readNews,
  type Start,
  startName,
  wantsNews,
} from './names.ts'
import { type News, pack } from './pack.ts'
import { divide, newestOf, pieceSize, sizeOf } from './start.ts'

const minute = 60_000
/** More than that is too much for a storage. The oldest go first. */
const mostPieces = 60
/** An article may get into the database a moment after its time. */
const delay = 30_000

type Span = [from: number, to: number]

/**
 * Leaves the news of this device in the storage, for a browser that may not read the websites itself. One device does it
 * for all, as long as it goes on. While nobody has a browser open, once in an hour is enough.
 */
export async function leaveNews(context: Context, place: FilePlace): Promise<void> {
  const now = context.now()
  const state = await readNews(context)
  const { readerAt, hasPieces, hasStarts, at, fullAt } = state
  const isLeft = hasPieces || hasStarts || isForgotten(now, readerAt)
  if (!wantsNews(now, readerAt) && !isLeft) return
  const isWatched = isWithin(now, readerAt, hour)
  if (isWithin(now, at, isWatched ? 4 * minute : 55 * minute)) return
  // A try costs as much as a success, and only the person can make room.
  if (isWithin(now, fullAt, hour)) return
  if (await costsMoney(context, isWatched)) return
  if (wantsNews(now, readerAt) && (await isQuiet(context, place, state, isWatched))) return

  await noteNews(context, { at: now })
  const { flags, pieces, starts } = readNames(
    (await inFolder(context, place, (folder) => folder.list())) ?? [],
  )
  const remove = (gone: { file: SharedFile }[]) => removeAll(context, place, gone)
  // The person may have used no browser for weeks. Then nothing has to stay there.
  if (!flags.some((flag) => wantsNews(now, flag.at)))
    return remove([...pieces, ...starts, ...flags.filter((flag) => isForgotten(now, flag.at))])
  const next = await plan(context, now, pieces, isWatched)
  const feeds = await readFeeds(context)
  if (!next) return helpOut(context, place, starts, feeds, leaseOf(isWatched))
  const { spans, replaced } = next
  // The new ones may need the room.
  await remove([...pieces, ...starts].filter((piece) => isOld(piece, now)))
  for (const [name, [from, to]] of spans) {
    // It has the same in it.
    if (pieces.some(({ file }) => file.name === name)) continue
    const articles = await readArticles(context, `${recent} AND a.fetched_at <= ?`, [
      ...since(context, from),
      to,
    ])
    const text = await pack({ feeds, articles })
    // The person has chosen another storage.
    if (!(await write(context, place, name, text))) return
  }
  await noteNews(context, {
    covered: now,
    coveredIn: place.id,
    told: printOf(feeds),
    hasPieces: true,
    // Those were in another storage.
    ...(state.coveredIn !== place.id && { startAt: undefined, noRoomAt: undefined }),
  })
  const rest = pieces.filter((piece) => piece !== replaced && !isOld(piece, now))
  const most = Math.max(0, rest.length + spans.size - mostPieces)
  const surplus = rest.toSorted((a, b) => a.to - b.to).slice(0, most)
  await remove(replaced && !spans.has(replaced.file.name) ? [replaced, ...surplus] : surplus)
  await leaveStart(context, place, starts, feeds)
}

/**
 * Once a week, the newest articles of every feed go there too. Else a browser would never see a feed that is quiet for
 * longer, and have gaps after a while in which it was closed.
 */
async function leaveStart(
  context: Context,
  place: FilePlace,
  starts: Start[],
  feeds: News['feeds'],
): Promise<void> {
  const now = context.now()
  const { startAt, started, noRoomAt } = await readNews(context)
  if (isWithin(now, noRoomAt, day)) return
  const last = lastStart(starts, now)
  if (last && last.to !== startAt)
    return noteNews(context, { startAt: last.to, started: undefined })
  if (last && !(await lacksOne(context, feeds, started, last.to))) return

  const isDone = (one: Start) => isWhole(one, starts)
  // A few parts are of no use.
  await removeAll(
    context,
    place,
    starts.filter((one) => !isDone(one)),
  )
  const device = await deviceId(context)
  const parts = await divide(context, feeds)
  try {
    for (const [index, part] of parts.entries()) {
      const articles = await readArticles(
        context,
        'FROM articles a WHERE a.n IN (SELECT value FROM json_each(?))',
        [JSON.stringify(part.articles)],
      )
      const name = startName(device, now, index + 1, parts.length)
      const text = await pack({ feeds: part.feeds, articles })
      if (!(await put(context, place, name, text))) return
    }
  } catch (error) {
    if (!(error instanceof FullError)) throw error
    // What is new is worth more than this. So it gets the room back, and goes on as before.
    await noteNews(context, { noRoomAt: now })
    const { starts } = readNames((await inFolder(context, place, (folder) => folder.list())) ?? [])
    return removeAll(
      context,
      place,
      starts.filter((one) => one.device === device && one.to === now),
    )
  }
  await noteNews(context, {
    startAt: now,
    started: feeds.map(({ id }) => id),
    missedAt: undefined,
    hasStarts: true,
  })
  await removeAll(context, place, starts.filter(isDone))
}

/** The newest one that still counts. */
const lastStart = (starts: Start[], now: number): Start | undefined =>
  starts
    .filter((one) => isWithin(now, one.to, newsDays * day) && isWhole(one, starts))
    .toSorted((a, b) => b.to - a.to)[0]

/**
 * Whether a feed is neither in the last start nor in the news since then. Someone may have followed it again, or on a
 * server, somebody else had it before. Then its articles are here already.
 */
async function lacksOne(
  { db }: Context,
  feeds: News['feeds'],
  started: string[] | undefined,
  startAt: number,
): Promise<boolean> {
  const known = new Set(started)
  const others = feeds.filter(({ id, isEmpty }) => !isEmpty && !known.has(id))
  if (!started || others.length === 0) return false
  const rows = await db.all(
    'SELECT 1 FROM feeds WHERE id IN (SELECT value FROM json_each(?)) AND ifnull(found_at, 0) <= ? LIMIT 1',
    [JSON.stringify(others.map(({ id }) => id)), startAt],
  )
  return rows.length > 0
}

/** The device that leaves the news may have the first version, which leaves no start. Then this one does it after a while. */
async function helpOut(
  context: Context,
  place: FilePlace,
  starts: Start[],
  feeds: News['feeds'],
  patience: number,
): Promise<void> {
  const now = context.now()
  const { missedAt } = await readNews(context)
  if (lastStart(starts, now))
    return missedAt === undefined ? undefined : noteNews(context, { missedAt: undefined })
  if (!isWithin(now, missedAt, day)) return noteNews(context, { missedAt: now })
  if (!isWithin(now, missedAt, patience)) await leaveStart(context, place, starts, feeds)
}

/** Once in a day there is something also without news, so that the browser knows that this device is still there. */
async function isQuiet(
  context: Context,
  { id }: FilePlace,
  state: Awaited<ReturnType<typeof readNews>>,
  isWatched: boolean,
): Promise<boolean> {
  const now = context.now()
  const { hasPieces, covered = 0, coveredIn, told, startAt, noRoomAt } = state
  if (!hasPieces || coveredIn !== id || !isWithin(now, covered, day)) return false
  if (!isWithin(now, startAt, newsDays * day) && !isWithin(now, noRoomAt, day)) return false
  if (await hasNewsSince(context, covered)) return false
  // Whether a feed is in order is no news, but whoever is in front of a browser sees it.
  return !isWatched || told === printOf(await readFeeds(context))
}

const printOf = (feeds: News['feeds']) =>
  hashId(JSON.stringify(feeds.map(({ id, error }) => [id, error])))

/** Undefined when the person has chosen another storage. */
const put = (
  context: Context,
  place: FilePlace,
  name: string,
  text: string,
): Promise<boolean | undefined> =>
  inFolder(context, place, async (folder) => {
    await folder.write(name, text)
    return true
  })

async function write(...file: Parameters<typeof put>): Promise<boolean | undefined> {
  const [context] = file
  try {
    return await put(...file)
  } catch (error) {
    if (error instanceof FullError) await noteNews(context, { fullAt: context.now() })
    throw error
  }
}

/** Someone who waits in front of a browser gets the news also over a mobile network, unless they chose otherwise. */
async function costsMoney(context: Context, isWatched: boolean): Promise<boolean> {
  const { host } = context
  if (!host.isOnWifi || (await host.isOnWifi())) return false
  return !isWatched || waitsForWifi({ ...context, isUnasked: true })
}

async function removeAll(
  context: Context,
  place: FilePlace,
  gone: { file: SharedFile }[],
): Promise<void> {
  for (const { file } of gone)
    await inFolder(context, place, (folder) => folder.remove(file).catch(() => {}))
}

/** After so long, another device is taken for gone. It may only be asleep, but someone is waiting. */
const leaseOf = (isWatched: boolean) => (isWatched ? 15 * minute : 3 * hour)

/**
 * The files to write, by their names, or nothing while another device leaves the news. A small file of this device is
 * written anew with what came since, and all others stay as they are.
 */
async function plan(
  context: Context,
  now: number,
  pieces: Piece[],
  isWatched: boolean,
): Promise<{ spans: Map<string, Span>; replaced?: Piece } | undefined> {
  const device = await deviceId(context)
  const lease = leaseOf(isWatched)
  // A file from a clock that is ahead by more would be the last one for ever.
  const past = pieces.filter(({ to }) => to <= now + lease).toSorted((a, b) => a.to - b.to)
  const last = past.at(-1)
  const own = past.findLast((piece) => piece.device === device)
  if (last && last !== own && now - last.to < lease) return undefined
  // Some feeds are visited once in a day. So what this device had shortly before that, the other one may have missed.
  const since = Math.max(now - newsDays * day, (last?.to ?? 0) - day)
  const named = (spans: Span[]) =>
    new Map(spans.map((span) => [pieceName(device, ...span), span] as const))
  if (!own || own.to < since) return { spans: named(await split(context, since, now)) }
  const held = (await sizesSince(context, own.from))
    .filter(({ at }) => at <= own.to)
    .reduce((sum, { size }) => sum + size, 0)
  if (held > pieceSize * 0.8)
    return { spans: named(await split(context, Math.min(own.to, now) - delay, now)) }
  return { spans: named(await split(context, Math.min(own.from, now), now)), replaced: own }
}

async function split(context: Context, from: number, to: number): Promise<Span[]> {
  const spans: Span[] = []
  let [begin, end, held] = [from, from, 0]
  for (const { at, size } of await sizesSince(context, from)) {
    if (held > 0 && held + size > pieceSize) {
      spans.push([begin, end])
      begin = end
      held = 0
    }
    held += size
    end = at
  }
  return [...spans, [begin, Math.max(begin, to)] satisfies Span].slice(-mostPieces)
}

/**
 * SQL for what came after a point in time, from the feeds that brought something since. It takes the person and that
 * point three times. A feed that is new here brings articles that are older than the others, and only the newest of
 * those count. It begins with what has arrived, and looks for the newest of feeds that the person follows only, or a
 * server on Cloudflare would read all articles of many weeks again and again, and use up its day.
 */
const recent = `FROM articles a INDEXED BY articles_by_arrival CROSS JOIN feeds f ON f.id = a.feed_id
    CROSS JOIN subscriptions s ON s.feed_id = f.id
  WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')} AND f.found_at > ?
    AND (a.published_at > ? - ${90 * day} OR a.n IN (${newestOf('s.feed_id')})) AND a.fetched_at > ?`

const since = ({ userId }: Context, from: number) => [userId, from, from, from]

const hasNewsSince = async (context: Context, from: number): Promise<boolean> =>
  (await context.db.all(`SELECT 1 ${recent} LIMIT 1`, since(context, from))).length > 0

/** How much came at each moment. */
const sizesSince = (context: Context, from: number) =>
  context.db.all<{ at: number; size: number }>(
    `SELECT a.fetched_at AS at, sum(${sizeOf('a')}) AS size
      ${recent} AND a.fetched_at <= ? GROUP BY at ORDER BY at`,
    [...since(context, from), context.now()],
  )

/** `which` is SQL for the articles, and what else it needs. */
async function readArticles(
  { db, userId }: Context,
  which: string,
  params: Value[],
): Promise<News['articles']> {
  const rows = await db.all<Omit<News['articles'][number], 'tags'> & { tags: string }>(
    `SELECT a.feed_id AS feed, a.guid, a.url, a.discussion, a.title, a.excerpt, a.content,
      CASE WHEN a.full_outdated = 0 THEN a.full_content END AS whole, a.author, a.image_url AS image,
      a.image_small AS small, a.lang, a.tags, a.published_at AS at, EXISTS (SELECT 1 FROM marks m
        WHERE m.user_id = ? AND m.article_id = a.id AND m.read = 1) AS read ${which} ORDER BY a.n`,
    [userId, ...params],
  )
  return rows.map((row) => ({ ...row, tags: JSON.parse(row.tags) }))
}

/** One that this device has not reached yet is not in order either. */
const readFeeds = ({ db, userId }: Context): Promise<News['feeds']> =>
  db.all(
    `SELECT f.id, f.title, f.site_url AS site, f.icon_url AS icon, f.error,
        f.fetched_at AS readAt, f.article_count = 0 AS isEmpty FROM feeds f
      JOIN subscriptions s ON s.feed_id = f.id WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')}
      AND f.fetched_at IS NOT NULL`,
    [userId],
  )
