import { inFolder } from '../connecting.ts'
import type { Context } from '../context.ts'
import type { FilePlace } from '../exchange.ts'
import { isNoMail } from '../mail/privacy.ts'
import { deviceId } from '../places.ts'
import { waitsForWifi } from '../wifi.ts'
import {
  day,
  hour,
  isOld,
  isWithin,
  newsDays,
  noteNews,
  type Piece,
  pieceName,
  readNames,
  readNews,
  wantsNews,
} from './names.ts'
import { type News, pack } from './pack.ts'

const minute = 60_000
/** As many letters go into one file. Packed, that are about 150 kB. */
const pieceSize = 500_000
/** More than that is too much for a storage. The oldest go first. */
const mostPieces = 60
/** Another device leaves the news when the one that did so says nothing for so long. */
const lease = 3 * hour
/** An article may get into the database a moment after its time. */
const delay = 2 * minute

type Span = [from: number, to: number]

/**
 * Leaves the news of this device in the storage, for a browser that may not read the websites itself. One device does it
 * for all, as long as it goes on. While nobody has a browser open, once in an hour is enough.
 */
export async function leaveNews(context: Context, place: FilePlace): Promise<void> {
  const now = context.now()
  const { readerAt, hasPieces, at, covered } = await readNews(context)
  if (!wantsNews(now, readerAt) && !hasPieces) return
  const isWatched = isWithin(now, readerAt, hour)
  if (isWithin(now, at, isWatched ? 4 * minute : 55 * minute)) return
  if (await costsMoney(context, isWatched)) return
  // Once in a day also without news, so that the browser knows that this device is still there.
  const isQuiet = isWithin(now, covered, day) && !(await hasNewsSince(context, covered ?? 0))
  if (isQuiet && wantsNews(now, readerAt)) return

  await noteNews(context, { at: now })
  const { flags, pieces } = readNames(
    (await inFolder(context, place, (folder) => folder.list())) ?? [],
  )
  const remove = (gone: Piece[]) => removePieces(context, place, gone)
  // The person may have used no browser for weeks. Then nothing has to stay there.
  if (!flags.some((flag) => wantsNews(now, flag.at))) return remove(pieces)

  const device = await deviceId(context)
  const last = pieces.toSorted((a, b) => a.to - b.to).at(-1)
  if (last && last.device !== device && isWithin(now, last.to, lease)) return
  const { spans, replaced } = await plan(context, now, last, last?.device === device)
  for (const [index, [from, to]] of spans.entries()) {
    const articles = await readArticles(context, index === 0 ? from - delay : from, to)
    const text = await pack({ feeds: await readFeeds(context), articles })
    const isLeft = await inFolder(context, place, async (folder) => {
      await folder.write(pieceName(device, from, to), text)
      return true
    })
    // The person has chosen another storage.
    if (!isLeft) return
    if (index === spans.length - 1) await noteNews(context, { covered: to, hasPieces: true })
  }
  const rest = pieces.filter((piece) => !replaced.includes(piece) && !isOld(piece, now))
  const most = Math.max(0, rest.length + spans.length - mostPieces)
  const surplus = rest.toSorted((a, b) => a.to - b.to).slice(0, most)
  await remove([...replaced, ...pieces.filter((piece) => isOld(piece, now)), ...surplus])
}

/** Someone who waits in front of a browser gets the news also over a mobile network, unless they chose otherwise. */
async function costsMoney(context: Context, isWatched: boolean): Promise<boolean> {
  const { host } = context
  if (!host.isOnWifi || (await host.isOnWifi())) return false
  return !isWatched || waitsForWifi({ ...context, isUnasked: true })
}

async function removePieces(context: Context, place: FilePlace, pieces: Piece[]): Promise<void> {
  for (const { file } of pieces)
    await inFolder(context, place, (folder) => folder.remove(file).catch(() => {}))
}

/**
 * The files to write. A small one of this device is written anew with what came since, and all others stay as they are.
 * What another device has left ends a little earlier, because the two do not visit the feeds at the same time.
 */
async function plan(context: Context, now: number, last: Piece | undefined, isOwn: boolean) {
  const start = now - newsDays * day
  if (!last || last.to < start) return { spans: await split(context, start, now), replaced: [] }
  const covered = Math.min(last.to, now)
  if (!isOwn) return { spans: await split(context, covered - hour, now), replaced: [] }
  const held = (await sizesSince(context, last.from))
    .filter(({ at }) => at <= covered)
    .reduce((sum, { size }) => sum + size, 0)
  const isFull = held > pieceSize * 0.8
  const spans = await split(context, isFull ? covered : last.from, now)
  return { spans, replaced: isFull ? [] : [last] }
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
 * point three times. A feed that is new here brings articles that are older than the others.
 */
const recent = `FROM subscriptions s JOIN feeds f ON f.id = s.feed_id JOIN articles a ON a.feed_id = f.id
  WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')} AND f.found_at > ?
    AND a.published_at > ? - ${90 * day} AND a.fetched_at > ?`

const since = ({ userId }: Context, from: number) => [userId, from, from, from]

const hasNewsSince = async (context: Context, from: number): Promise<boolean> =>
  (await context.db.all(`SELECT 1 ${recent} LIMIT 1`, since(context, from))).length > 0

/** How much came at each moment. */
const sizesSince = (context: Context, from: number) =>
  context.db.all<{ at: number; size: number }>(
    `SELECT a.fetched_at AS at, sum(400 + length(a.content) + ifnull(length(a.full_content), 0)) AS size
      ${recent} AND a.fetched_at <= ? GROUP BY at ORDER BY at`,
    [...since(context, from), context.now()],
  )

async function readArticles(context: Context, from: number, to: number): Promise<News['articles']> {
  const rows = await context.db.all<Omit<News['articles'][number], 'tags'> & { tags: string }>(
    `SELECT a.feed_id AS feed, a.guid, a.url, a.discussion, a.title, a.excerpt, a.content,
      CASE WHEN a.full_outdated = 0 THEN a.full_content END AS whole, a.author, a.image_url AS image,
      a.image_small AS small, a.lang, a.tags, a.published_at AS at ${recent} AND a.fetched_at <= ? ORDER BY a.n`,
    [...since(context, from), to],
  )
  return rows.map((row) => ({ ...row, tags: JSON.parse(row.tags) }))
}

/** One that this device has not reached yet is not in order either. */
const readFeeds = ({ db, userId }: Context): Promise<News['feeds']> =>
  db.all(
    `SELECT f.id, f.title, f.site_url AS site, f.icon_url AS icon, f.error FROM feeds f
      JOIN subscriptions s ON s.feed_id = f.id WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('f.id')}
      AND f.fetched_at IS NOT NULL`,
    [userId],
  )
