import { inFolder } from '../connecting.ts'
import { safeUrl } from '../content/nodes.ts'
import { countWords, htmlToText } from '../content/text.ts'
import type { Context } from '../context.ts'
import { runAll, type Statement } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { articleId, type ParsedFeed } from '../feed/parse.ts'
import { deviceId } from '../places.ts'
import { type Elsewhere, takeFeeds } from '../refresh.ts'
import { indexAgainStatement } from '../search.ts'
import {
  flagName,
  hour,
  isOld,
  isWithin,
  noteNews,
  type Piece,
  readNames,
  readNews,
  wantsNews,
} from './names.ts'
import { type News, unpack } from './pack.ts'

const minute = 60_000

/**
 * Takes the news that another device has left for this browser, and says in the storage that this browser is there.
 * Returns how many articles are new.
 */
export async function takeNews(
  context: Context,
  place: FilePlace,
  isAsked: boolean,
): Promise<number> {
  const now = context.now()
  const { at, fedAt, seen = {} } = await readNews(context)
  // Someone new may wait for the very first ones, while they open the app on their phone.
  if (!isAsked && isWithin(now, at, fedAt ? 4 * minute : 50_000)) return 0
  await noteNews(context, { at: now })
  const pieces = (await inFolder(context, place, (folder) => lookAround(context, folder))) ?? []
  const isDoubled = (one: Piece) =>
    pieces.some(
      (other) =>
        other !== one &&
        other.device === one.device &&
        other.from <= one.from &&
        other.to >= one.to,
    )
  const there = new Set(pieces.map(({ file }) => file.name))
  const known = Object.fromEntries(Object.entries(seen).filter(([name]) => there.has(name)))
  // The feeds may come from the other device after their articles, because they are in other files.
  const came = await feedsAmong(context, Object.values(known).flat())
  const fresh = pieces.filter(
    ({ file }) => known[file.name]?.some((feed) => came.has(feed)) ?? true,
  )
  let added = 0
  for (const piece of fresh.toSorted((a, b) => a.to - b.to)) {
    let unknown: string[] = []
    if (!isDoubled(piece)) {
      const text = await inFolder(context, place, (folder) => folder.read(piece.file))
      // The other device has just written it anew, under another name.
      if (text === undefined) continue
      const news = await unpack(text)
      if (news) {
        const taken = await store(context, news)
        added += taken.added
        unknown = taken.unknown
        await noteNews(context, { fed: news.feeds.map(({ id }) => id), fedAt: piece.to })
      }
    }
    // Each one counts at once, because the page may be closed before the last.
    known[piece.file.name] = unknown
    await noteNews(context, { seen: known })
  }
  return added
}

/** Which of these feeds are here. */
const feedsAmong = async ({ db }: Context, ids: string[]): Promise<Set<string>> => {
  const rows = await db.all<{ id: string }>(
    'SELECT id FROM feeds WHERE id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  )
  return new Set(rows.map(({ id }) => id))
}

/** What is there. The files that nobody needs any more go, whoever has written them. */
async function lookAround(
  context: Context,
  folder: Parameters<Parameters<typeof inFolder>[2]>[0],
): Promise<Piece[]> {
  const now = context.now()
  const device = await deviceId(context)
  const { flags, pieces } = readNames(await folder.list())
  const isGone = (piece: Piece) => isOld(piece, now)
  const others = flags.filter((flag) => flag.device !== device && !wantsNews(now, flag.at))
  // First, because they may take the room that the rest needs.
  for (const { file } of [...others, ...pieces.filter(isGone)])
    await folder.remove(file).catch(() => {})
  const mine = flags.filter((flag) => flag.device === device)
  if (!mine.some(({ at }) => isWithin(now, at, hour / 2)))
    // In a storage without any room, there may still be something to read.
    await folder.write(flagName(device, now), 'news, please').then(
      () => Promise.all(mine.map(({ file }) => folder.remove(file).catch(() => {}))),
      () => {},
    )
  return pieces.filter((piece) => !isGone(piece))
}

/** Returns how many articles are new, and which feeds with articles are unknown here. */
async function store(
  context: Context,
  { feeds, articles }: News,
): Promise<{ added: number; unknown: string[] }> {
  const { db, now, changed } = context
  const all = Map.groupBy(articles, ({ feed }) => feed)
  const read = feeds.flatMap(({ id, title, site, icon, readAt }): [string, Elsewhere][] => {
    const list = all.get(id) ?? []
    if (list.length === 0) return []
    const feed = { title, siteUrl: safeUrl(site), iconUrl: safeUrl(icon) }
    const parsed = { ...feed, lang: list[0]?.lang ?? undefined, articles: list.map(toParsed) }
    return [[id, { parsed, readAt }]]
  })
  const { added, addresses } = await takeFeeds(context, new Map(read))
  const statements: Statement[] = articles.flatMap(({ feed, guid, whole }) => {
    const address = addresses.get(feed)
    if (address === undefined) return []
    const id = articleId(address, guid)
    const text = whole === null ? '' : htmlToText(whole)
    return [
      // The other device has looked for its picture already.
      { sql: 'UPDATE articles SET looked_up = 1 WHERE id = ?', params: [id] },
      ...(whole === null
        ? []
        : [
            {
              sql: 'UPDATE articles SET full_content = ?, full_at = ?, words = ? WHERE id = ? AND full_content IS NULL',
              params: [whole, now(), countWords(text), id],
            },
            indexAgainStatement(id, text),
          ]),
    ]
  })
  // What went wrong there is worth more than that this page may not look.
  for (const { id, icon, error, readAt } of feeds) {
    const time = Math.min(readAt, now())
    statements.push({
      // Unless this page has read it since.
      sql: `UPDATE feeds SET error = iif(ifnull(fetched_at, 0) <= ?, ?, error), icon_url = ifnull(icon_url, ?),
        fetched_at = iif(fetched_at < ?, ?, fetched_at) WHERE id = ?`,
      params: [time, error, safeUrl(icon) ?? null, time, time, id],
    })
  }
  await runAll(db, statements)
  // A rule may have raised an alert.
  changed('feeds', 'articles', 'notices')
  return { added, unknown: read.flatMap(([id]) => (addresses.has(id) ? [] : [id])) }
}

const toParsed = (article: News['articles'][number]): ParsedFeed['articles'][number] => {
  const text = htmlToText(article.content)
  return {
    guid: article.guid,
    // Whatever is in the storage, only addresses of websites can become links.
    url: safeUrl(article.url),
    discussion: safeUrl(article.discussion),
    title: article.title,
    excerpt: article.excerpt,
    content: article.content,
    text,
    author: article.author ?? undefined,
    imageUrl: safeUrl(article.image),
    isImageSmall: article.small === 1,
    tags: article.tags,
    words: countWords(text),
    publishedAt: article.at,
  }
}
