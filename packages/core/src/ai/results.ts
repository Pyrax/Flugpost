import type { MarkdownFile } from '../careful.ts'
import type { Article } from '../commands/articles.ts'
import type { Feed } from '../commands/feeds.ts'
import { type Folder, isSameName } from '../commands/folders.ts'
import type { Versions } from '../commands/whole.ts'
import type { Connector } from '../connectors/types.ts'
import { toMarkdown } from '../content/markdown.ts'
import { parseContent } from '../content/nodes.ts'
import { beginning } from '../content/text.ts'
import { shownText, teaserWords } from '../content/whole.ts'
import type { Context } from '../context.ts'
import { hostOf } from '../feed/parse.ts'
import type { Loaded } from '../loading.ts'
import { readSettings } from '../settings.ts'
import { partOf, type Reading, sizeIn } from './reading.ts'

/** Long lists only say what is true. Everywhere else, leaving it out would hide that something is off. */
const manyRows = new Set(['articles.list', 'articles.top', 'discover.browse'])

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
export function shorten(name: string, result: unknown, clock: Clock, reading: Reading): string {
  if (result === undefined) return 'Done.'
  if (result === null) return 'There is none.'
  // The time in here goes back as it is, to undo this or to go on from there.
  if (name === 'articles.mark' || name === 'markdown.changes')
    return cutAt(JSON.stringify(result), 24_000)
  if (['articles.get', 'articles.loadFull', 'articles.rewrite'].includes(name))
    return articleText(result as Article, clock, reading, name === 'articles.rewrite')
  if (name === 'articles.versions') return versionsText(result as Versions, clock, reading)
  if (name === 'markdown.get') {
    const file = result as MarkdownFile
    return JSON.stringify({
      ...file,
      content: partOf(file.content, reading, 'markdown.get, the same fields'),
    })
  }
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

/** An article as Markdown, and after AI has rewritten it also the version that is new. */
function articleText(article: Article, clock: Clock, reading: Reading, isRewritten: boolean) {
  const { id, title, url, discussion, feedTitle, publishedAt, noteText, change, more, words } =
    article
  const { isEdited, isLess } = article as Loaded
  const version = (isRewritten && change?.content) || undefined
  const facts = {
    id,
    title,
    url,
    discussion: discussion ?? undefined,
    feedTitle,
    publishedAt: clock(publishedAt),
    noteText,
  }
  if (version) {
    const size = sizeIn(reading.room, version)
    const isWhole = version.length <= size
    return JSON.stringify({
      ...facts,
      version: isWhole
        ? version
        : `${beginning(version, size)} (cut, the person sees all of it, and so does markdown.get with the version "ai")`,
    })
  }
  return JSON.stringify({
    ...facts,
    isEdited,
    isLess,
    // The website could not be reached, or shows the rest only to its subscribers.
    note:
      more !== 'no' && words < teaserWords
        ? 'This is what the feed sent. The rest could not be loaded.'
        : undefined,
    text: partOf(toMarkdown(parseContent(shownText(article), url)), reading),
  })
}

/** The newest ones. Two of them have as much room together as two articles, and more of them share it. */
function versionsText({ versions, knownAt }: Versions, clock: Clock, { room, from = 0 }: Reading) {
  const shown = versions.slice(0, 5)
  // A beginning beside a whole article would look as if the website had removed the rest.
  const isWhole =
    shown.every(({ whole }) => whole !== null) &&
    shown.some(({ whole }) => whole !== shown[0]?.whole)
  const texts = shown.map(({ at, title, content, whole }) => ({
    fetchedAt: clock(at),
    title,
    text: toMarkdown(parseContent(isWhole ? (whole ?? '') : content)),
  }))
  const [longest = ''] = texts.map(({ text }) => text).sort((a, b) => b.length - a.length)
  // All of them end at the same place, so that one number is enough to go on.
  const end = from + sizeIn(room, longest, Math.min(1, 2 / shown.length))
  return JSON.stringify({
    count: versions.length,
    knownAt: knownAt ? clock(knownAt) : undefined,
    versions: texts.map(({ text, ...rest }) => ({
      ...rest,
      text: text.slice(from, end).toWellFormed(),
    })),
    ...(!isWhole && { note: 'These are the texts of the feed, which may be only the beginning.' }),
    ...(longest.length > end && {
      cut: `The texts go on: this is up to character ${end} of ${longest.length}. Read on with articles.versions, the same id and from: ${end}, before you say what else was changed.`,
    }),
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
