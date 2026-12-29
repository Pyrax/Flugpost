import { sideBySide } from '../breathe.ts'
import { isMedia, teaserWords } from '../content/whole.ts'
import type { Context } from '../context.ts'
import { storageTrouble } from '../db.ts'
import { communityOf } from '../feed/discussion.ts'
import { hashId } from '../id.ts'
import { loadWhole, SilentError } from '../loading.ts'
import { isNoMail } from '../mail/privacy.ts'
import { hostIn, isOnline } from '../online.ts'
import { deviceId } from '../places.ts'
import { readSettings } from '../settings.ts'
import { isInPart, isShared, rankOf, readLimit } from './indexes.ts'
import { day, hour, newsDays } from './names.ts'
import { newest } from './start.ts'

/** A round of this device may take so long, */
const longest = 60_000
/** and asks for so many articles, not more than some of them from the same website. */
const atOnce = 40
const ofOneSite = 10
/** After so many refusals, a website is left alone for a day, and an article after so many tries. */
const mostRefusals = 3
const mostTries = 3

interface Row {
  id: string
  url: string
  feedId: string
  /** Someone has opened the article in the last days, maybe in the browser that cannot load the rest. */
  isOpened: number
  withoutMore: number
}

/**
 * Whether this device has asked the website for an article already. It does so again after a day, after an edit, or when
 * someone has opened the article since then. Some feeds edit their articles every few minutes, so that has to wait a bit.
 */
const isAsked = (openedAt: string) =>
  `EXISTS (SELECT 1 FROM loaded_ahead h WHERE h.article_id = a.id
    AND (h.at > max(?, ${openedAt}, min(ifnull(a.edited_at, 0), ?))
      OR (h.failed >= ${mostTries} AND h.at > max(${openedAt}, ifnull(a.edited_at, 0)))))`

/**
 * Articles of which this device only has a teaser, or a text from before an edit, and which are not in the storage
 * either. Those that someone has opened come first, and then the newest of the last days and of every feed. The days
 * count from when an article was published, because it comes to each device at another time.
 */
export async function findInPart(context: Context): Promise<Row[]> {
  const { db, userId, host } = context
  // Cloudflare allows only a few requests in one go. Nobody has asked for these pages, so they never cost mobile data.
  if (host.visitsAtOnce || (await host.isOnWifi?.()) === false) return []
  const now = context.now()
  const [{ wholeArticles }, limit] = await Promise.all([
    readSettings(db, userId),
    readLimit(context),
  ])
  const since = now - newsDays * day
  const lately = [now - day, now - hour]
  const isMissing = (openedAt = '0') =>
    `a.is_whole = 0 AND a.url IS NOT NULL AND NOT ${isAsked(openedAt)} AND NOT ${isShared('ifnull(a.edited_at, 0)')}`
  const missing = [...lately, userId]
  const rows = await db.all<Row>(
    `WITH ${newest},
      open (n) AS (SELECT a.n FROM marks m INDEXED BY marks_changed CROSS JOIN articles a ON a.id = m.article_id
        WHERE m.user_id = ? AND m.updated_at > ? AND m.opened_at > ? AND (a.full_content IS NULL OR a.full_outdated > 0)
        AND ${isMissing('m.opened_at')}),
      edited (n) AS (SELECT a.n FROM articles a INDEXED BY articles_edited
        WHERE a.edited_at > ? AND a.full_content IS NOT NULL AND a.full_outdated = 1 AND ${isMissing()}),
      part (n) AS (SELECT a.n FROM articles a INDEXED BY articles_in_part
        WHERE ${isInPart} AND a.fetched_at > ? AND a.published_at > ? AND ${isMissing()}
        UNION SELECT a.n FROM newest w CROSS JOIN articles a ON a.n = w.n WHERE ${isInPart} AND ${isMissing()}),
      always (n) AS (SELECT a.n FROM subscriptions s CROSS JOIN articles a INDEXED BY articles_by_feed ON a.feed_id = s.feed_id
        WHERE s.user_id = ? AND s.deleted = 0 AND s.options ->> 'fullText' = 1 AND (a.published_at > ? OR a.n IN newest)
        AND a.full_content IS NULL AND ${isMissing()})
      SELECT a.id, a.url, a.feed_id AS feedId, a.n IN open AS isOpened, f.without_more AS withoutMore
      FROM articles a CROSS JOIN feeds f ON f.id = a.feed_id CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id
        LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      WHERE a.n IN (SELECT n FROM open UNION SELECT n FROM edited UNION SELECT n FROM part UNION SELECT n FROM always)
        AND s.deleted = 0 AND ${isNoMail('a.feed_id')} AND ${rankOf} > ? AND ifnull(s.options ->> 'fullText', ?) = 1
        AND (s.options ->> 'fullText' = 1 OR a.words < ${teaserWords} OR a.full_content IS NOT NULL)
        AND (a.n IN open OR ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0)
      ORDER BY isOpened DESC, ${rankOf} DESC`,
    [
      userId,
      ...[userId, since, since, ...missing],
      ...[now - 2 * day, ...missing],
      ...[since, since, ...missing, ...missing],
      ...[userId, since, ...missing],
      ...[userId, limit, Number(wholeArticles)],
    ],
  )
  const wanted = rows.filter(({ url }) => mayLoadAhead(url))
  if (wanted.length === 0) return []
  const rests = await resting(context)
  return spread(
    wanted.filter((row) => row.isOpened || !rests(row)),
    await deviceId(context),
  )
}

/** Devices that are at work at the same moment begin with different articles, or all would load the same ones. */
function spread(rows: Row[], device: string): Row[] {
  const first = rows.filter(({ isOpened }) => isOpened)
  const next = rows.slice(first.length, first.length + 2 * atOnce)
  const mixed = next
    .map((row) => ({ row, place: hashId(device + row.id) }))
    .toSorted((a, b) => (a.place < b.place ? -1 : 1))
  return [...first, ...mixed.map(({ row }) => row), ...rows.slice(first.length + next.length)]
}

/** Films have no more text, a discussion only has what others say, and Google News only leads to the articles. */
export const mayLoadAhead = (url: string) =>
  !isMedia(url) && !communityOf(url) && hostIn(url) !== 'news.google.com'

/**
 * Some websites let no program in, and others never have more than their feed. A few tries in a day are enough to notice
 * that this has changed.
 */
async function resting({ db, now }: Context): Promise<(row: Row) => boolean> {
  const tries = await db.all<Pick<Row, 'feedId' | 'url'> & { failed: number }>(
    `SELECT a.feed_id AS feedId, a.url, h.failed > 0 AS failed FROM loaded_ahead h
      CROSS JOIN articles a ON a.id = h.article_id WHERE h.at > ? AND a.url IS NOT NULL`,
    [now() - day],
  )
  const refusals = Map.groupBy(
    tries.filter(({ failed }) => failed),
    ({ url }) => hostIn(url),
  )
  const asked = new Set(tries.map(({ feedId }) => feedId))
  return ({ url, feedId, withoutMore }) =>
    (refusals.get(hostIn(url))?.length ?? 0) >= mostRefusals ||
    (withoutMore >= 3 && asked.has(feedId))
}

/**
 * Loads the rest of these articles from their websites before anyone opens them here, because a browser cannot do that
 * itself. Returns how many have more text now.
 */
export async function loadAhead(context: Context, rows: Row[]): Promise<number> {
  const { db, host, now } = context
  const begin = now()
  const isOver = async () => now() - begin > longest || (await host.isOnWifi?.()) === false
  const note = (row: Row, isFailed: boolean) =>
    db.run(
      `INSERT INTO loaded_ahead (article_id, at, failed) VALUES (?, ?, ?)
        ON CONFLICT DO UPDATE SET at = excluded.at, failed = iif(excluded.failed, failed + 1, 0)`,
      [row.id, now(), Number(isFailed)],
    )
  let loaded = 0
  let answers = 0
  const unanswered: Row[] = []
  /** Returns whether the website let this device have a look. */
  const load = async (row: Row): Promise<boolean> => {
    try {
      const { full } = await loadWhole(context, { id: row.id, isAhead: true }, false)
      if (full) loaded++
      answers++
      await note(row, false)
      return true
    } catch (error) {
      if (storageTrouble(error)) throw error
      if (error instanceof SilentError) {
        unanswered.push(row)
        return false
      }
      answers++
      await note(row, true)
      return false
    }
  }
  // When none of them answers, there is probably no network.
  const isHopeless = () => unanswered.length >= 4 && answers === 0
  const sites = Map.groupBy(rows, ({ url }) => hostIn(url))
  const chosen = new Set(
    [...sites.values()].flatMap((list) => list.slice(0, ofOneSite)).slice(0, atOnce),
  )
  const visits = [...sites.values()].map((list) => async () => {
    let refusals = 0
    let pause = 0
    for (const row of list.filter((one) => chosen.has(one))) {
      // A slow website gets more time between two visits.
      await new Promise((done) => setTimeout(done, pause))
      if (isHopeless() || refusals >= mostRefusals || (await isOver())) return
      const since = now()
      if (!(await load(row))) refusals++
      pause = Math.min(now() - since, 5000)
    }
  })
  await sideBySide(visits, 4)
  if (unanswered.length > 0) {
    const silent = new Set(unanswered.map(({ url }) => hostIn(url)))
    // Without a network, they are asked again the next time.
    if (!(await host.wasAway?.(begin)) && (await isOnline(context, silent)) !== false)
      for (const row of unanswered) await note(row, true)
  }
  if (loaded > 0) context.changed('texts')
  return loaded
}
