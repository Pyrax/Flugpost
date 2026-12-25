import type { Article } from '../commands/articles.ts'
import type { Feed } from '../commands/feeds.ts'
import { type Folder, isSameName } from '../commands/folders.ts'
import type { Versions } from '../commands/whole.ts'
import type { Connector } from '../connectors/types.ts'
import { toMarkdown } from '../content/markdown.ts'
import { parseContent } from '../content/nodes.ts'
import { shownText } from '../content/whole.ts'
import type { Context } from '../context.ts'
import { hostOf } from '../feed/parse.ts'
import { readSettings } from '../settings.ts'

/** Long lists only say what is true. Everywhere else, leaving it out would hide that something is off. */
const manyRows = new Set(['articles.list', 'articles.top', 'discover.browse'])

/** The beginning of an article. Without a word about the rest, the assistant would take it for the whole one. */
function beginningOf(text: string, room: number): string {
  if (text.length <= room) return text
  const part = Math.floor((room / text.length) * 100)
  return `${text.slice(0, room)} (cut, this is only the first ${part} % of the article)`
}

type Clock = (time: number) => string

/**
 * Times as the person sees them, such as 2026-12-24T18:30+01:00. An AI would take a time in London for theirs. A search
 * after this time may run on a server in another zone, and with a space in it, it would look for the hour as a word.
 */
export async function clockOf({ db, userId }: Context): Promise<Clock> {
  const { timeZone } = await readSettings(db, userId)
  const format = new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  })
  return (time) => {
    const local = format.format(time).replace(' ', 'T')
    // Some zones are a quarter of an hour apart, and the seconds are missing here.
    const ahead = Math.round((Date.parse(`${local}Z`) - time) / 900_000) * 15
    const part = (count: number) => `${Math.floor(count)}`.padStart(2, '0')
    const away = Math.abs(ahead)
    return `${local}${ahead < 0 ? '-' : '+'}${part(away / 60)}:${part(away % 60)}`
  }
}

/** Articles come as Markdown, and long lists lose what the assistant does not need. */
export function shorten(name: string, result: unknown, clock: Clock): string {
  if (result === undefined) return 'Done.'
  if (result === null) return 'There is none.'
  // The time in here goes back as it is, to undo this or to go on from there.
  if (name === 'articles.mark' || name === 'markdown.changes')
    return cutAt(JSON.stringify(result), 24_000)
  if (name === 'articles.get') {
    const article = result as Article
    const { id, title, url, discussion, feedTitle, publishedAt, noteText } = article
    return JSON.stringify({
      id,
      title,
      url,
      discussion: discussion ?? undefined,
      feedTitle,
      publishedAt: clock(publishedAt),
      noteText,
      text: beginningOf(toMarkdown(parseContent(shownText(article), url)), 14_000),
    })
  }
  if (name === 'articles.versions') return versionsText(result as Versions, clock)
  if (name === 'articles.markAllRead') {
    // One time undoes it. Thousands of ids would not fit into an answer.
    const { ids, at } = result as { ids: string[]; at: number }
    return JSON.stringify({ count: ids.length, at })
  }
  if (name === 'connections.catalog') return JSON.stringify(servicesOf(result as Catalog))
  const text = JSON.stringify(
    name === 'feeds.list' ? inRows(result as FeedList, clock) : result,
    (key, value) =>
      value === null ||
      (value === false && manyRows.has(name)) ||
      ['imageUrl', 'iconUrl', 'storyId', 'fetchedAt', 'textAt', 'prompt', 'words'].includes(key)
        ? undefined
        : typeof value === 'number' && /(At|since|until)$/i.test(key) && value > 1e12
          ? clock(value)
          : value,
  )
  // Whoever sorts feeds has to see all of them. Many hundreds fit.
  const room = name === 'feeds.list' || name === 'stats.reading' ? 150_000 : 24_000
  return cutAt(text, room)
}

const cutAt = (text: string, room: number) =>
  text.length > room ? `${text.slice(0, room)} (cut, ask for less)` : text

/** The newest ones, each with as much of its text as there is room for. */
function versionsText({ versions, knownAt }: Versions, clock: Clock): string {
  const shown = versions.slice(0, 5)
  const room = 40_000 / shown.length
  // A beginning beside a whole article would look as if the website had removed the rest.
  const isWhole =
    shown.every(({ whole }) => whole !== null) &&
    shown.some(({ whole }) => whole !== shown[0]?.whole)
  const texts = shown.map(({ at, title, content, whole }) => {
    const text = toMarkdown(parseContent(isWhole ? (whole ?? '') : content))
    return {
      fetchedAt: clock(at),
      title,
      text: text.length > room ? `${text.slice(0, room)} (cut)` : text,
    }
  })
  return JSON.stringify({
    count: versions.length,
    knownAt: knownAt ? clock(knownAt) : undefined,
    versions: texts,
    ...(!isWhole && { note: 'These are the texts of the feed, which may be only the beginning.' }),
  })
}

type Catalog = { connectors: Pick<Connector, 'name' | 'group' | 'help' | 'fields' | 'takes'>[] }

/** All services that can be connected. With everything about their fields, there would be room for half of them. */
const servicesOf = ({ connectors }: Catalog) =>
  connectors.map(({ name, group, help, fields, takes }) => ({
    name,
    group,
    help,
    needs: fields.map(({ label, optional }) => (optional ? `${label} (optional)` : label)).join(),
    takes: takes?.join(),
  }))

type FeedList = { feeds: Feed[]; aside: Feed[]; folders: Folder[]; unread: number }

/** Hundreds of feeds in few words, and the folders first. */
function inRows({ folders, feeds, aside, unread }: FeedList, clock: Clock) {
  const byId = new Map(folders.map((folder) => [folder.id, folder.name]))
  const isTwice = (name: string) => folders.filter((one) => isSameName(one.name, name)).length > 1
  const row = ({ id, title, url, folderId, unread, lastArticleAt, options, ...feed }: Feed) => ({
    id,
    title,
    site: hostOf(url),
    folder: folderId ? byId.get(folderId) : undefined,
    folderId: folderId && isTwice(byId.get(folderId) ?? '') ? folderId : undefined,
    unread,
    lastArticle: lastArticleAt && clock(lastArticleAt).slice(0, 10),
    options: Object.keys(options).length > 0 ? options : undefined,
    error: feed.error,
    isGone: feed.isGone || undefined,
    isAssigned: feed.groupId ? true : undefined,
  })
  return { unread, folders, feeds: feeds.map(row), aside: aside.map(row) }
}
