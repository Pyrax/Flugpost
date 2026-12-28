import { breathe } from '../breathe.ts'
import { FullError } from '../clouds/index.ts'
import { isMuchLess } from '../content/edits.ts'
import { countWords, htmlToText } from '../content/text.ts'
import type { Context } from '../context.ts'
import { chunk, marks } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { deviceId } from '../places.ts'
import { findInPart, loadAhead } from './ahead.ts'
import { costsMoney, listBundles, pauseOf, put, removeAll } from './files.ts'
import {
  bestFirst,
  findWanted,
  mendTimes,
  noteIndex,
  printOf,
  readIndexes,
  type Wanted,
} from './indexes.ts'
import {
  type Bundle,
  bundleKey,
  day,
  filesOf,
  hour,
  isLeftover,
  isWithin,
  noteNews,
  readNews,
  renewDays,
  wantsNews,
} from './names.ts'
import { type Entry, pack } from './pack.ts'
import { pieceSize } from './start.ts'

/** Files with fewer words than that are put together when there are so many of them. */
const fewWords = 30_000
const mostSmall = 10

/**
 * Leaves whole articles in the storage, which a browser may not load from most websites itself. First it looks what is
 * there already, from this device or any other one, and loads what is missing everywhere. Then it only sends what
 * nobody has sent, or what has another text by now. `isTight` says that there was no room for something else.
 */
export async function leaveTexts(
  context: Context,
  place: FilePlace,
  isTight: boolean,
): Promise<void> {
  const { host } = context
  const now = context.now()
  const { readerAt, hasTexts, textsIn, ...before } = await readNews(context)
  // What is there then goes together with the news.
  if (!wantsNews(now, readerAt)) return
  // The person may have had another storage until now.
  const { textsAt, textsFullAt, checkedAt, clearedAt }: Partial<typeof before> =
    textsIn === place.id ? before : {}
  // The news, and all else that people sync, are worth more. Another device may fill the room again, but not all day.
  if (isTight)
    return hasTexts && !isWithin(now, clearedAt, day) ? makeRoom(context, place) : undefined
  if (isWithin(now, textsFullAt, day)) return
  const isWatched = isWithin(now, readerAt, hour)
  const isDue = !isWithin(now, textsAt, day)
  // A server on Cloudflare loads nothing ahead, and may only read so many rows in a day.
  const pause = pauseOf(isWatched && !host.visitsAtOnce)
  if (!isDue && isWithin(now, checkedAt, pause)) return
  if (await costsMoney(context, isWatched)) return
  await noteNews(context, { textsAt, textsFullAt, clearedAt, checkedAt: now, textsIn: place.id })
  await mendTimes(context)
  // Cloudflare allows only a few requests in one go.
  const inPart = async () => (host.visitsAtOnce ? [] : await findInPart(context))
  if (!isDue && !(await inPart()).length && !(await findFresh(context)).length) return

  await noteNews(context, { textsAt: now })
  let bundles = await look(context, place)
  if (!bundles) return
  if ((await loadAhead(context, await inPart())) > 0) {
    // Meanwhile, another device may have done the same.
    bundles = await look(context, place)
    if (!bundles) return
  }
  try {
    const wanted = await findFresh(context)
    if (wanted.length > 0) await send(context, place, wanted)
    await tidy(context, place, bundles)
  } catch (error) {
    if (!(error instanceof FullError)) throw error
    await noteNews(context, { textsFullAt: context.now() })
    await stepBack(context, place, now)
  }
}

const findFresh = async (context: Context): Promise<Wanted[]> =>
  (await findWanted(context)).filter(({ isThere, isOutdated }) => !isThere && !isOutdated)

/** The files that are in the storage, as soon as all of their indexes are known here. */
async function look(context: Context, place: FilePlace): Promise<Bundle[] | undefined> {
  const bundles = await listBundles(context, place)
  return bundles && (await readIndexes(context, place, bundles)) ? bundles : undefined
}

/** What this and all other devices have sent goes, because the others may be asleep. */
async function makeRoom(context: Context, place: FilePlace): Promise<void> {
  const now = context.now()
  await noteNews(context, { clearedAt: now, textsFullAt: now, textsIn: place.id })
  await removeAll(context, place, ((await listBundles(context, place)) ?? []).flatMap(filesOf))
}

/**
 * There was no room for the last file that this device wrote since then. The one before it goes as well, so that some
 * is left for the news. Without an index, a text only takes room.
 */
async function stepBack(context: Context, place: FilePlace, since: number): Promise<void> {
  const device = await deviceId(context)
  const own = ((await listBundles(context, place)) ?? []).filter((one) => one.device === device)
  const [halves, whole] = [
    own.filter(({ texts, index }) => !texts || !index),
    own.filter(({ texts, index, at }) => texts && index && at >= since),
  ]
  const last = whole.toSorted((a, b) => b.at - a.at || b.part - a.part).slice(0, 1)
  await removeAll(context, place, [...halves, ...last].flatMap(filesOf))
}

interface Text {
  n: number
  id: string
  /** Null where the website has no more than the feed. */
  html: string | null
  /** What the storage has, or null when it has nothing. */
  known: string | null
  knownIn: string | null
  knownAt: number
  knownWords: number
  /** Whether that was loaded after the last edit that this device knows of. */
  isFresh: number
}

/** Whether nobody needs this text, because the storage has the same or a better one. Otherwise it goes there. */
function isKnown({ known, knownWords, isFresh }: Text, print: string, words: number): boolean {
  if (known === null) return false
  if (print === '') return known !== '' || isFresh === 1
  // After an edit, a browser waits for word that the text is still the right one.
  return known === print ? isFresh === 1 : isMuchLess(words, knownWords)
}

/** What an index says of a text that was loaded `at` this time. */
function entryOf({ id, html, known, knownAt, knownWords }: Text, at: number): Entry {
  if (html === null) return [id, at, '', 0]
  const words = countWords(htmlToText(html))
  // The website may have shown another device only the beginning since then.
  const isBetter = known && isMuchLess(knownWords, words)
  return [id, isBetter ? Math.max(at, knownAt + 1) : at, printOf(html), words]
}

/**
 * Writes these texts into new files. One that says the same as what is there already stays here, unless it goes there
 * `again`, in the place of a file that is removed after that. Returns false when the person has chosen another storage.
 */
async function send(
  context: Context,
  place: FilePlace,
  wanted: Pick<Wanted, 'n' | 'at'>[],
  again = false,
): Promise<boolean> {
  const { db, userId } = context
  const device = await deviceId(context)
  // Both can happen at the same moment, and need other names.
  const time = context.now() + Number(again)
  let part = 0
  let texts: [id: string, html: string][] = []
  let entries: Entry[] = []
  let held = 0
  const write = async () => {
    const key = bundleKey(device, time, ++part)
    const isWritten =
      (await put(context, place, `${key}.texts`, await pack('texts', texts))) &&
      (await put(context, place, `${key}.index`, await pack('index', entries)))
    if (isWritten) await noteIndex(context, key, entries)
    texts = []
    entries = []
    held = 0
    return isWritten
  }
  for (const some of chunk(wanted, 20)) {
    const times = new Map(some.map(({ n, at }) => [n, at]))
    const rows = await db.all<Text>(
      `SELECT a.n, a.id, a.full_content AS html, k.print AS known, k.file AS knownIn, k.at AS knownAt, k.words AS knownWords,
          k.at >= ifnull(a.edited_at, 0) AS isFresh
        FROM articles a LEFT JOIN shared_texts k ON k.rowid = (SELECT t.rowid FROM shared_texts t
          WHERE t.user_id = ? AND t.article_id = a.id ORDER BY ${bestFirst} LIMIT 1)
        WHERE a.n IN (${marks(some.length)}) AND (a.full_content IS NOT NULL OR a.is_whole = 1)`,
      [userId, ...times.keys()],
    )
    for (const row of rows) {
      await breathe()
      const { id, html } = row
      const entry = entryOf(row, times.get(row.n) ?? 0)
      const [, at, print, words] = entry
      if (!again && isKnown(row, print, words)) {
        // Nobody has to hear of that, and this device does not have to look again.
        await db.run(
          'UPDATE shared_texts SET at = max(at, ?) WHERE user_id = ? AND article_id = ? AND file = ?',
          [at, userId, id, row.knownIn],
        )
        continue
      }
      const size = html?.length ?? 0
      if (held > 0 && held + size > pieceSize && !(await write())) return false
      if (html !== null) texts.push([id, html])
      entries.push(entry)
      held += size
    }
  }
  return entries.length === 0 || Boolean(await write())
}

/** How many letters each of these files holds that are still wanted. */
async function lettersOf(
  { db }: Context,
  bundles: Bundle[],
  live: Map<string, { id: string }[]>,
): Promise<Map<string, number>> {
  const texts = bundles.flatMap(({ key }) => (live.get(key) ?? []).map(({ id }) => [key, id]))
  const rows = await db.all<{ file: string; size: number }>(
    `SELECT j.value ->> 0 AS file, sum(ifnull(length(a.full_content), 0)) AS size
      FROM json_each(?) j CROSS JOIN articles a ON a.id = j.value ->> 1 GROUP BY file`,
    [JSON.stringify(texts)],
  )
  return new Map(rows.map(({ file, size }) => [file, size]))
}

/**
 * Removes what nobody needs any more. Many small files of this device become a large one, and what is still wanted after
 * weeks is written anew. Whoever has these texts already sees that in the new index, and does not load them again.
 */
async function tidy(context: Context, place: FilePlace, bundles: Bundle[]): Promise<void> {
  const { db, userId } = context
  const now = context.now()
  const device = await deviceId(context)
  const wanted = new Map((await findWanted(context)).map((one) => [one.id, one]))
  // Where several devices have left the same text, all of them agree on which one stays.
  const rows = await db.all<{ file: string; id: string; at: number }>(
    `SELECT t.file, t.article_id AS id, t.at FROM shared_texts t WHERE t.user_id = ? AND t.article_id <> ''
      ORDER BY ${bestFirst}`,
    [userId],
  )
  const best = new Map(rows.toReversed().map((row) => [row.id, row]))
  const live = Map.groupBy(
    [...best.values()].filter(({ id }) => wanted.has(id)),
    ({ file }) => file,
  )
  const [left, others] = [
    bundles.filter((bundle) => isLeftover(bundle, now)),
    bundles.filter((bundle) => !isLeftover(bundle, now)),
  ]
  const own = others.filter((bundle) => bundle.device === device && bundle.texts && bundle.index)
  const wordsIn = ({ key }: Bundle) =>
    (live.get(key) ?? []).reduce((sum, { id }) => sum + (wanted.get(id)?.words ?? 0), 0)
  const isEmpty = ({ key }: Bundle) => !live.has(key)
  const short = own.filter((bundle) => !isEmpty(bundle) && wordsIn(bundle) < fewWords)
  // With many pictures, a file is full of letters with few words in it. Another one would be no larger.
  const letters =
    short.length < mostSmall ? new Map<string, number>() : await lettersOf(context, short, live)
  const small = short.filter(({ key }) => (letters.get(key) ?? 0) < pieceSize / 2)
  const again = own.filter(
    (bundle) =>
      !isEmpty(bundle) &&
      (now - bundle.at > renewDays * day ||
        // Its times are from a clock that was ahead.
        bundle.at > now + hour ||
        (small.length >= mostSmall && small.includes(bundle))),
  )
  await removeAll(context, place, [...left, ...own.filter(isEmpty)].flatMap(filesOf))
  const texts = again.flatMap(({ key }) =>
    (live.get(key) ?? []).map(({ id, at }) => ({ n: wanted.get(id)?.n ?? 0, at })),
  )
  if (texts.length > 0 && (await send(context, place, texts, true)))
    await removeAll(context, place, again.flatMap(filesOf))
}
