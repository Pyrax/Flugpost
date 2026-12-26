import { z } from 'zod'
import { command } from '../context.ts'
import { readSpec } from '../rules.ts'
import { isoDay } from '../saving.ts'
import { readSettings } from '../settings.ts'
import { hereAt, readsEdit, rememberKnown, sameTextAt } from '../versions.ts'
import { assertKnown } from './marking.ts'

const day = 86_400_000

interface FeedStats {
  feedId: string
  /** What arrived since the feed was added, without what a rule hides. */
  received: number
  opened: number
  seconds: number
  /** drop: it fills the lists and is hardly opened. favor: it sends little, and most of that is opened. */
  advice?: 'drop' | 'favor'
}

interface Row extends FeedStats {
  addedAt: number
  folderId: string | null
  /** Opened, also at another outlet that reports the same story, or kept by hand. */
  read: number
  /** Read, or told in an alert. */
  used: number
  isAssigned: number
  isKept: number
}

/** For how many of the counted days someone has followed a feed. */
const daysOf = ({ addedAt }: Row, now: number, span: number) =>
  Math.min(span, (now - addedAt) / day)

/** Advice needs two weeks, because the first days of a feed say little. */
const isKnown = ({ addedAt }: Row, now: number) => now - addedAt >= 14 * day

const sumOf = (rows: Row[]) => ({
  received: rows.reduce((sum, { received }) => sum + received, 0),
  read: rows.reduce((sum, { read }) => sum + read, 0),
})

/**
 * A feed that fills the lists and is used less than once a week. It also has to be used much less than the others:
 * whoever opens one article of thirty everywhere is no better served without it, and a quiet feed without an opened
 * article is mostly chance.
 */
function isFlood(row: Row, rows: Row[], now: number, span: number): boolean {
  const all = sumOf(rows)
  const others = sumOf(rows.filter((other) => other !== row))
  const expected = others.received > 0 ? (row.received * others.read) / others.received : 0
  return (
    isKnown(row, now) &&
    all.read >= 20 &&
    row.received >= Math.max(30, 0.03 * all.received) &&
    row.used <= daysOf(row, now, span) / 7 &&
    expected >= 8 &&
    row.used <= expected / 8
  )
}

/** One that is mostly opened, more than usual, and small enough to get lost among the others. */
const isFavorite = (row: Row, usual: ReturnType<typeof sumOf>, now: number, span: number) =>
  isKnown(row, now) &&
  row.received >= 3 &&
  row.received <= daysOf(row, now, span) &&
  row.opened > row.received / 2 &&
  row.opened / row.received >= (1.5 * usual.read) / usual.received

/** Counts by the days on the reader's calendar. Day 0 is today. */
function byDay(
  times: { time: number; opened: number; seconds: number }[],
  now: number,
  timeZone: string,
) {
  const dateOf = (time: number) => Date.parse(isoDay(time, timeZone))
  const today = dateOf(now)
  const days = new Map<number, { day: number; opened: number; seconds: number }>()
  for (const { time, opened, seconds } of times) {
    const ago = Math.round((today - dateOf(time)) / day)
    const entry = days.get(ago) ?? { day: ago, opened: 0, seconds: 0 }
    entry.opened += opened
    entry.seconds += seconds
    days.set(ago, entry)
  }
  return [...days.values()]
}

const reading = command({
  summary:
    'Your own reading statistics for each feed: how much arrived since you added it, how much of it you opened, feeds that fill your lists although you hardly open them (drop), and small ones you mostly open (favor)',
  effect: 'read',
  input: z.object({ days: z.number().int().min(1).max(365).default(90) }),
  async run({ db, userId, now }, { days }) {
    const time = now()
    const { keepDays, mergeStories, timeZone } = await readSettings(db, userId)
    // Read articles are deleted after a while and unread ones are not. Beyond that, every feed would look ignored.
    const span = Math.min(days, keepDays || days)
    const since = time - span * day
    const isShown = 'ifnull(m.muted, 0) = 0'
    const isRead = `m.opened_at IS NOT NULL OR m.note IS NOT NULL OR a.n IN read_with_others
      OR (m.bookmarked_at IS NOT NULL AND m.bookmark_changed_at > 1)`
    const [rows, times, rules] = await Promise.all([
      db.all<Row>(
        `WITH read_stories AS (SELECT b.story_id FROM marks n JOIN articles b ON b.id = n.article_id
            WHERE n.user_id = ? AND n.opened_at > ? AND ?),
          -- Asking each article for its story would read all of them, and not only the index.
          read_with_others AS (SELECT n FROM articles WHERE story_id IN read_stories),
          alerts AS (SELECT article_id FROM notices WHERE user_id = ? AND kind = 'alert' AND status IN ('new', 'seen', 'held'))
          SELECT s.feed_id AS feedId, s.added_at AS addedAt, s.folder_id AS folderId,
          s.group_id IS NOT NULL AS isAssigned, ifnull(s.options ->> 'keep', 0) AS isKept,
          count(a.id) FILTER (WHERE ${isShown}) AS received,
          count(m.opened_at) FILTER (WHERE ${isShown}) AS opened,
          ifnull(sum(m.seconds) FILTER (WHERE ${isShown}), 0) AS seconds,
          count(a.id) FILTER (WHERE ${isShown} AND (${isRead})) AS read,
          count(a.id) FILTER (WHERE ${isShown} AND (${isRead} OR a.id IN alerts)) AS used
          FROM subscriptions s LEFT JOIN articles a ON a.feed_id = s.feed_id AND a.published_at > max(?, s.added_at)
          LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
          WHERE s.user_id = ? AND s.deleted = 0 GROUP BY s.feed_id ORDER BY received DESC, opened DESC`,
        [userId, since, Number(mergeStories), userId, since, userId],
      ),
      // No time zone begins its day within a quarter of an hour.
      db.all<{ time: number; opened: number; seconds: number }>(
        `SELECT opened_at / 900000 * 900000 AS time, count(*) AS opened, sum(seconds) AS seconds FROM marks
          WHERE user_id = ? AND opened_at > ? GROUP BY 1 ORDER BY 1 DESC`,
        [userId, time - days * day],
      ),
      db.all<{ spec: string }>(
        "SELECT spec FROM rules WHERE user_id = ? AND kind = 'alert' AND enabled = 1 AND deleted = 0",
        [userId],
      ),
    ])
    const floods = new Set(rows.filter((row) => isFlood(row, rows, time, span)))
    const usual = sumOf(rows.filter((row) => !floods.has(row)))
    const watched = new Set(
      rules.flatMap(({ spec }) => {
        const { feeds = [], folders = [] } = readSpec(spec) ?? {}
        return [...feeds, ...folders]
      }),
    )
    const adviceOn = (row: Row) => {
      if (floods.has(row)) return row.isAssigned || row.isKept ? undefined : 'drop'
      const isWatched = watched.has(row.feedId) || watched.has(row.folderId ?? '')
      return !isWatched && isFavorite(row, usual, time, span) ? 'favor' : undefined
    }
    return {
      /** Fewer than asked for when read articles are deleted earlier. */
      days: span,
      feeds: rows.map((row): FeedStats => {
        const { feedId, received, opened, seconds } = row
        return { feedId, received, opened, seconds, advice: adviceOn(row) }
      }),
      daily: byDay(times, time, timeZone),
    }
  },
})

const track = command({
  summary:
    'Remember that an article was opened and how long it was read. Used only for your own statistics.',
  effect: 'write',
  input: z.object({
    id: z.string(),
    seconds: z.number().min(0).max(3600).default(0),
    textAt: z
      .number()
      .int()
      .min(0)
      .max(8.64e15)
      .optional()
      .describe('The one of the text that was read, where that may be an older one by now'),
  }),
  async run(context, { id, seconds, textAt }) {
    await assertKnown(context, id)
    const { db, userId, now } = context
    // The time of the mark stays. It tells when someone last chose read or unread, and another device may be later. Only
    // a mark that nobody made, such as that of an old article, gets one, and one of an article that was edited since.
    // Else the other devices would not hear of it, or a day later.
    await db.run(
      `INSERT INTO marks (user_id, article_id, opened_at, seconds, updated_at, text_at)
        SELECT ?, a.id, ?, ?, ?, ifnull(?, ${hereAt('a', 'm')})
        FROM articles a LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.id = ?
        ON CONFLICT (user_id, article_id) DO UPDATE SET opened_at = coalesce(marks.opened_at, excluded.opened_at),
        seconds = marks.seconds + excluded.seconds, ${rememberKnown},
        updated_at = iif(marks.updated_at = 0 OR ${readsEdit}, excluded.updated_at, marks.updated_at),
        text_at = max(excluded.text_at, ifnull(${sameTextAt}, 0))`,
      [userId, now(), Math.round(seconds), now(), textAt ?? null, userId, id],
    )
  },
})

export const statisticsCommands = { 'stats.reading': reading, 'articles.track': track }
