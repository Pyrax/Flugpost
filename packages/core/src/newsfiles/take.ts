import { inFolder } from '../connecting.ts'
import { safeUrl } from '../content/nodes.ts'
import { countWords, htmlToText } from '../content/text.ts'
import type { Context } from '../context.ts'
import { runAll, type Statement } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { notSent } from '../feed/health.ts'
import { articleId, type ParsedFeed } from '../feed/parse.ts'
import { deviceId } from '../places.ts'
import { type Elsewhere, takeFeeds } from '../refresh.ts'
import { indexAgainStatement } from '../search.ts'
import {
  type Bundle,
  day,
  filesOf,
  flagName,
  hour,
  isLeftover,
  isOld,
  isWithin,
  newsDays,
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
 * Returns how many articles are new, and the files with whole texts that are there. Nothing says that it did not look.
 */
export async function takeNews(
  context: Context,
  place: FilePlace,
  isAsked: boolean,
): Promise<{ added: number; bundles: Bundle[] } | undefined> {
  const now = context.now()
  const { at, fedAt, isBusy, seen = {} } = await readNews(context)
  // Someone new may wait for the very first ones, while they open the app on their phone. It also takes that a while to
  // leave them all.
  if (!isAsked && isWithin(now, at, fedAt && !isBusy ? 4 * minute : 50_000)) return undefined
  await noteNews(context, { at: now })
  const found = await inFolder(context, place, (folder) => lookAround(context, folder))
  if (!found) return undefined
  const { starts, pieces, bundles } = found
  const isDoubled = (one: Piece) =>
    pieces.some(
      (other) =>
        other !== one &&
        other.device === one.device &&
        other.from <= one.from &&
        other.to >= one.to,
    )
  const inOrder = [pieces, starts].flatMap((list) => list.toSorted((a, b) => a.to - b.to))
  const there = new Set(inOrder.map(({ file }) => file.name))
  const known = Object.fromEntries(Object.entries(seen).filter(([name]) => there.has(name)))
  // The feeds may come from the other device after their articles, because they are in other files.
  const came = await feedsAmong(context, Object.values(known).flat())
  const fresh = inOrder.filter(
    ({ file }) => known[file.name]?.some((feed) => came.has(feed)) ?? true,
  )
  let added = 0
  for (const piece of fresh) {
    let unknown: string[] = []
    const isStart = starts.includes(piece)
    if (isStart || !isDoubled(piece)) {
      const text = await inFolder(context, place, (folder) => folder.read(piece.file))
      // The other device has just written it anew, under another name.
      if (text === undefined) continue
      const news = await unpack('news', text)
      if (news) {
        // First of all, so that a visit that fails meanwhile does not call them broken again.
        await noteFed(context, news, piece.to, isStart)
        const taken = await store(context, news, isStart)
        added += taken.added
        unknown = taken.unknown
      }
    }
    // Each one counts at once, because the page may be closed before the last.
    known[piece.file.name] = unknown
    await noteNews(context, { seen: known })
  }
  await noteNews(context, { isBusy: fresh.length > 0 })
  // Otherwise they may still be on their way.
  if (fresh.length === 0 && pieces.length > 0 && starts.length === 0) await noteMissing(context)
  return { added, bundles }
}

/** The first version with these files leaves no start. Without a word about that, people would wait for ever. */
async function noteMissing(context: Context): Promise<void> {
  const { fed = [] } = await readNews(context)
  const missing = await context.db.all(
    `UPDATE feeds SET error = ? WHERE fetched_at IS NULL AND error IS NULL
      AND id IN (SELECT value FROM json_each(?)) RETURNING id`,
    [notSent, JSON.stringify(fed)],
  )
  if (missing.length > 0) context.changed('feeds')
}

/** Which feeds the other device reads. A part of a start only has some of them. */
async function noteFed(
  context: Context,
  { feeds }: News,
  time: number,
  isPart: boolean,
): Promise<void> {
  const ids = feeds.map(({ id }) => id)
  const { fed = [], fedAt } = await readNews(context)
  if (isPart && isWithin(context.now(), fedAt, (newsDays + 1) * day))
    return noteNews(context, { fed: [...new Set([...fed, ...ids])] })
  return noteNews(context, { fed: ids, fedAt: time })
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
): Promise<{ starts: Piece[]; pieces: Piece[]; bundles: Bundle[] }> {
  const now = context.now()
  const device = await deviceId(context)
  const { flags, pieces, starts, bundles } = readNames(await folder.list())
  const isGone = (piece: Piece) => isOld(piece, now)
  const others = flags.filter((flag) => flag.device !== device && !wantsNews(now, flag.at))
  // First, because they may take the room that the rest needs.
  const leftovers = bundles.filter((bundle) => isLeftover(bundle, now)).flatMap(filesOf)
  for (const { file } of [...others, ...[...pieces, ...starts].filter(isGone), ...leftovers])
    await folder.remove(file).catch(() => {})
  const mine = flags.filter((flag) => flag.device === device)
  if (!mine.some(({ at }) => isWithin(now, at, hour / 2)))
    // In a storage without any room, there may still be something to read.
    await folder.write(flagName(device, now), 'news, please').then(
      () => Promise.all(mine.map(({ file }) => folder.remove(file).catch(() => {}))),
      () => {},
    )
  const isHere = (piece: Piece) => !isGone(piece)
  return {
    starts: starts.filter(isHere),
    pieces: pieces.filter(isHere),
    bundles: bundles.filter((bundle) => !isLeftover(bundle, now)),
  }
}

/** Returns how many articles are new, and which feeds with articles are unknown here. */
async function store(
  context: Context,
  { feeds, articles }: News,
  isStart: boolean,
): Promise<{ added: number; unknown: string[] }> {
  const { db, now, changed } = context
  const all = Map.groupBy(articles, ({ feed }) => feed)
  const read = feeds.flatMap(({ id, title, site, icon, readAt }): [string, Elsewhere][] => {
    const list = all.get(id) ?? []
    if (list.length === 0) return []
    const feed = { title, siteUrl: safeUrl(site), iconUrl: safeUrl(icon) }
    const parsed = { ...feed, lang: list[0]?.lang ?? undefined, articles: list.map(toParsed) }
    const isTold = list.every(({ read }) => read !== undefined)
    const old = new Set(list.flatMap(({ guid, read }) => (read ? [guid] : [])))
    return [[id, { parsed, readAt, past: isTold ? { old, isStart } : undefined }]]
  })
  const { added, addresses } = await takeFeeds(context, new Map(read))
  // Older versions do not say when an article came. It was there at the latest when they read its feed.
  const readAt = new Map(feeds.map((feed) => [feed.id, feed.readAt]))
  const statements: Statement[] = articles.flatMap((article) => {
    const { feed, guid, whole } = article
    const address = addresses.get(feed)
    if (address === undefined) return []
    const id = articleId(address, guid)
    const text = whole === null ? '' : htmlToText(whole)
    return [
      editStatement(id, { cameAt: readAt.get(feed), ...article }, now()),
      // The other device has looked for its picture already.
      { sql: 'UPDATE articles SET looked_up = 1 WHERE id = ?', params: [id] },
      ...(whole === null
        ? []
        : [
            {
              // Nobody knows when it was loaded, so any other one is worth more.
              sql: `UPDATE articles SET full_content = ?, full_at = published_at, words = ?,
                  full_outdated = iif(content = ?, 0, full_outdated)
                WHERE id = ? AND full_content IS NULL`,
              params: [whole, countWords(text), article.content, id],
            },
            indexAgainStatement(id, text),
          ]),
    ]
  })
  // What went wrong there is worth more than that this page may not look, unless the page has read it since. A start may
  // be older than the news. Nobody has to wait for the articles of a feed that has none.
  for (const { id, icon, error, readAt, isEmpty } of feeds) {
    const time = Math.min(readAt, now())
    statements.push({
      sql: `UPDATE feeds SET error = ${isStart ? 'nullif(error, ?)' : 'iif(ifnull(fetched_at, 0) <= ?, ?, error)'},
        icon_url = ifnull(icon_url, ?), fetched_at = iif(${isEmpty ? 'ifnull(fetched_at, 0)' : 'fetched_at'} < ?, ?, fetched_at) WHERE id = ?`,
      params: [...(isStart ? [notSent] : [time, error]), safeUrl(icon) ?? null, time, time, id],
    })
  }
  await runAll(db, statements)
  // A rule may have raised an alert.
  changed('feeds', 'articles', 'notices')
  return { added, unknown: read.flatMap(([id]) => (addresses.has(id) ? [] : [id])) }
}

/**
 * The other device knows better when an article was edited, because word of that comes to this browser later, at times
 * even after the text that was loaded since then. It may also have missed the last edit. Then the article is the older
 * one here again, for as long as that device is the last one to tell. But one that has other words than what is here says
 * nothing about them.
 */
function editStatement(
  id: string,
  { title, content, editedAt = null, cameAt }: News['articles'][number],
  now: number,
): Statement {
  // Its clock may be ahead.
  const at = editedAt && Math.min(editedAt, now)
  return {
    sql: `UPDATE articles SET outdated_at = min(ifnull(outdated_at, ?), ?), edited_at = ifnull(edited_at, ?)
      WHERE id = ? AND title = ? AND content = ?`,
    params: [at, at ?? cameAt ?? null, at, id, title, content],
  }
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
    editedAt: article.editedAt ?? undefined,
  }
}
