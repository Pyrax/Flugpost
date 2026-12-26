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
  const { readerAt, hasPieces, at, fullAt } = state
  if (!wantsNews(now, readerAt) && !hasPieces && !isForgotten(now, readerAt)) return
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
  if (!next) return
  const { spans, replaced } = next
  const feeds = await readFeeds(context)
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
  const last = starts.find((one) => isWithin(now, one.to, newsDays * day) && isWhole(one, starts))
  if (last) return noteNews(context, { startAt: last.to })
  // A few parts are of no use, and may have filled the storage.
  await removeAll(
    context,
    place,
    starts.filter((one) => !isWhole(one, starts)),
  )
  const device = await deviceId(context)
  const parts = await divide(context, feeds)
  for (const [index, part] of parts.entries()) {
    const articles = await readArticles(
      context,
      'FROM articles a WHERE a.n IN (SELECT value FROM json_each(?))',
      [JSON.stringify(part.articles)],
    )
    const name = startName(device, now, index + 1, parts.length)
    if (!(await write(context, place, name, await pack({ feeds: part.feeds, articles })))) return
  }
  await noteNews(context, { startAt: now })
  await removeAll(
    context,
    place,
    starts.filter((one) => isWhole(one, starts)),
  )
}

/** Once in a day there is something also without news, so that the browser knows that this device is still there. */
async function isQuiet(
  context: Context,
  { id }: FilePlace,
  { hasPieces, covered = 0, coveredIn, told, startAt }: Awaited<ReturnType<typeof readNews>>,
  isWatched: boolean,
): Promise<boolean> {
  const now = context.now()
  if (!hasPieces || coveredIn !== id || !isWithin(now, covered, day)) return false
  if (!isWithin(now, startAt, newsDays * day)) return false
  if (await hasNewsSince(context, covered)) return false
  // Whether a feed is in order is no news, but whoever is in front of a browser sees it.
  return !isWatched || told === printOf(await readFeeds(context))
}

const printOf = (feeds: News['feeds']) =>
  hashId(JSON.stringify(feeds.map(({ id, error }) => [id, error])))

async function write(
  context: Context,
  place: FilePlace,
  name: string,
  text: string,
): Promise<boolean | undefined> {
  try {
    return await inFolder(context, place, async (folder) => {
      await folder.write(name, text)
      return true
    })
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
  // After so long, the other one is taken for gone. It may only be asleep, but someone is waiting.
  const lease = isWatched ? 15 * minute : 3 * hour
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
 * those count. It begins with what has arrived, or a server on Cloudflare would read all articles of many weeks again
 * and again, and use up its day.
 */
const recent = `FROM articles a INDEXED BY articles_by_arrival CROSS JOIN feeds f ON f.id = a.feed_id
    CROSS JOIN subscriptions s ON s.feed_id = f.id
  WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')} AND f.found_at > ?
    AND (a.published_at > ? - ${90 * day} OR a.n IN (${newestOf('a.feed_id')})) AND a.fetched_at > ?`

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
  { db }: Context,
  which: string,
  params: Value[],
): Promise<News['articles']> {
  const rows = await db.all<Omit<News['articles'][number], 'tags'> & { tags: string }>(
    `SELECT a.feed_id AS feed, a.guid, a.url, a.discussion, a.title, a.excerpt, a.content,
      CASE WHEN a.full_outdated = 0 THEN a.full_content END AS whole, a.author, a.image_url AS image,
      a.image_small AS small, a.lang, a.tags, a.published_at AS at ${which} ORDER BY a.n`,
    params,
  )
  return rows.map((row) => ({ ...row, tags: JSON.parse(row.tags) }))
}

/** One that this device has not reached yet is not in order either. */
const readFeeds = ({ db, userId }: Context): Promise<News['feeds']> =>
  db.all(
    `SELECT f.id, f.title, f.site_url AS site, f.icon_url AS icon, f.error,
        f.fetched_at AS readAt FROM feeds f
      JOIN subscriptions s ON s.feed_id = f.id WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')}
      AND f.fetched_at IS NOT NULL`,
    [userId],
  )
