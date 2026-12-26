import type { MarkdownFile } from './careful.ts'
import { type Article, articleCommands } from './commands/articles.ts'
import { wholeArticle } from './commands/whole.ts'
import { paragraphs } from './connectors/texts.ts'
import type { Item } from './connectors/types.ts'
import {
  escapeSigns,
  escapeText,
  firstLine,
  toMarkdown,
  withoutAddresses,
  withoutElements,
} from './content/markdown.ts'
import { parseContent } from './content/nodes.ts'
import { inVersion } from './content/version.ts'
import { shownText } from './content/whole.ts'
import { type Context, UserError } from './context.ts'
import { first } from './db.ts'
import { placeOf } from './feed/parse.ts'
import { hashId } from './id.ts'
import { assertAllOpen, isMail, mayLeave, mayTell } from './mail/privacy.ts'
import { readSettings, type Settings } from './settings.ts'
import { getSummary } from './summaries.ts'

type Front = Record<string, string | number | string[] | null | undefined>

/** Front matter is what Obsidian, Hugo and others read as properties. Strings are quoted, which is always valid YAML. */
export function frontMatter(values: Front): string {
  const lines = Object.entries(values).flatMap(([key, value]) => {
    if (value === null || value === undefined || value === '') return []
    if (Array.isArray(value))
      return value.length > 0
        ? [`${key}: [${value.map((entry) => JSON.stringify(entry)).join(', ')}]`]
        : []
    return [`${key}: ${typeof value === 'number' ? value : JSON.stringify(value)}`]
  })
  return `---\n${lines.join('\n')}\n---\n`
}

/** File systems count bytes, and a character of Japanese takes three of them. A name may have 255 in all. */
function cut(name: string, bytes: number): string {
  let result = ''
  let size = 0
  // No character has more than two of the signs that JavaScript counts.
  for (const char of [...name.slice(0, 200)].slice(0, 100)) {
    const code = char.codePointAt(0) ?? 0
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
    if (size > bytes) break
    result += char
  }
  return result
}

/** Removes what Windows, macOS, Android or Obsidian links do not allow in a file name. */
export function fileName(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|(?<!\.)\.+$/g, '')
  return (cut(name, 150).trim() || 'Untitled').replace(/^(con|prn|aux|nul|com\d|lpt\d)$/i, '$1_')
}

/** Making one of these takes much longer than using it. */
const dayFormats = new Map<string, Intl.DateTimeFormat>()
export function isoDay(time: number, timeZone: string): string {
  const format =
    dayFormats.get(timeZone) ?? new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone })
  dayFormats.set(timeZone, format)
  return format.format(time)
}

/** Files that begin with their day are in the right order everywhere. */
export const datedName = (title: string, time: number, timeZone: string) =>
  `${isoDay(time, timeZone)} ${fileName(title)}`
const tagName = (text: string) =>
  text
    .trim()
    .replace(/^#/, '')
    .replace(/[^\p{L}\p{N}/_-]+/gu, '-')
    .replace(/^-+|(?<!-)-+$/g, '')
const tagsOf = (...lists: string[][]) => [...new Set(lists.flat().map(tagName).filter(Boolean))]

/**
 * Obsidian with Templater can run what follows these signs in a new file as a program, also in a title or in an example
 * of code, and anyone may write an article.
 */
const asFile = (...parts: Parameters<typeof paragraphs>) =>
  `${paragraphs(...parts).replaceAll('<%', '< %')}\n`

/** What the AI wrote about an article, in words that stand beside it outside of Flugpost. */
function aiNote({ ai, change }: Article): Pick<Item, 'ai' | 'originalTitle'> {
  if (!change || !(ai.title || ai.excerpt)) return {}
  if (!ai.title) return { ai: 'AI summary.' }
  return {
    ai: `${ai.excerpt ? 'AI title and summary' : 'AI title'}. Original title: ${change.originalTitle}`,
    originalTitle: change.originalTitle,
  }
}

/** Which of two texts someone sees, when AI has written an article anew. */
export type TextVersion = 'ai' | 'original'

/** One article in every form that files and connections need. Its text is the original, unless someone wants another. */
export async function articleItem(
  context: Context,
  id: string,
  settings?: Settings,
  version?: TextVersion,
): Promise<Item & { file: MarkdownFile }> {
  const chosen = settings ?? (await readSettings(context.db, context.userId))
  const found = chosen.markdown.fullText
    ? await wholeArticle(context, id, false)
    : await articleCommands['articles.get'].run(context, { id })
  return itemFrom(found, chosen, found.bookmarkedAt ?? context.now(), version)
}

/** The same for an article that is here already. Without a day on which it was saved, the file does not name one. */
export function itemFrom(
  found: Article,
  { markdown, timeZone }: Settings,
  savedAt: number | null,
  version?: TextVersion,
): Item & { file: MarkdownFile } {
  // The title belongs to the text.
  const isChoice = version && found.change?.content
  const article = isChoice ? inVersion(found, version === 'original') : found
  const byAi = isChoice && version === 'ai' ? article.change : null
  const { id, title, url, discussion, author, feedTitle, publishedAt, noteText, change } = article
  const text = byAi?.content
    ? withoutElements(withoutAddresses(byAi.content))
    : toMarkdown(parseContent(shownText(article), url))
  const body = markdown.fullText ? text : article.excerpt
  const tags = tagsOf(markdown.tags, article.tags.slice(0, 5))
  const day = isoDay(publishedAt, timeZone)
  const front = frontMatter({
    title,
    original_title: change?.title && !change.hidden ? change.originalTitle : undefined,
    source: url,
    discussion,
    author,
    publisher: feedTitle,
    published: day,
    saved: savedAt === null ? undefined : isoDay(savedAt, timeZone),
    tags,
    ai_model:
      byAi?.contentModel ?? (article.ai.title || article.ai.excerpt ? change?.model : undefined),
  })
  const name = `Articles/${datedName(title, publishedAt, timeZone)}`
  return {
    id,
    kind: 'article',
    title,
    url,
    text: article.excerpt,
    markdown: body,
    ...aiNote(article),
    tags,
    note: noteText || undefined,
    outlet: feedTitle,
    author,
    image: article.imageUrl,
    publishedAt,
    file: {
      path: `${name}.md`,
      otherPath: `${name} (${cut(fileName(feedTitle), 60)}, ${isMail(id) ? id.slice(-4) : id.slice(0, 4)}).md`,
      content: asFile(
        front,
        `# ${escapeSigns(title)}`,
        url ? `[${escapeText(feedTitle)}](${url})` : escapeText(feedTitle),
        discussion && `[Discussion on ${escapeText(placeOf(discussion))}](${discussion})`,
        noteText && `## Note\n\n${noteText}`,
        noteText && '## Article',
        body,
      ),
      source: { kind: 'article', id },
    },
  }
}

export async function summaryItem(
  context: Context,
  id: string,
  settings?: Settings,
): Promise<Item & { file: MarkdownFile }> {
  const { markdown, timeZone } = settings ?? (await readSettings(context.db, context.userId))
  const summary = await getSummary(context, id)
  if (context.isForOthers) await assertAllOpen(context, summary.sources)
  const { title, topic, kind } = summary
  // One without a model is a list of titles, and those can be by an AI as well.
  const content = withoutAddresses(summary.content)
  const day = isoDay(summary.endsAt, timeZone)
  const tags = tagsOf(markdown.tags, ['summary'])
  const front = frontMatter({
    title,
    date: day,
    kind,
    topic,
    articles: summary.articles,
    tags,
    ai_model: summary.model,
    // There may be several of the same day, see careful.ts.
    flugpost: id,
  })
  const sources = summary.sources.map(
    (source, index) =>
      `${index + 1}. ${source.url ? `[${escapeText(source.title)}](${source.url})` : escapeText(source.title)} (${escapeText(source.outlet)})`,
  )
  const ai = summary.model ? 'Written by AI.' : undefined
  const body = paragraphs(
    ai && `*${ai}*`,
    withoutElements(content),
    sources.length > 0 && `## Sources\n\n${sources.join('\n')}`,
  )
  const name = `Summaries/${datedName(title, summary.endsAt, timeZone)}`
  return {
    id,
    kind: 'summary',
    title,
    url: null,
    // Without the signs that only Markdown needs.
    text: firstLine(summary.content),
    markdown: body,
    ai,
    tags,
    publishedAt: summary.createdAt,
    file: {
      path: `${name}.md`,
      otherPath: `${name} (${kind}, ${hashId(id).slice(0, 4)}).md`,
      content: asFile(front, `# ${escapeSigns(title)}`, body),
      source: { kind: 'summary', id },
    },
  }
}

/** What someone names by one of two ids. */
export async function namedItem(
  context: Context,
  {
    articleId,
    summaryId,
    version,
  }: { articleId?: string; summaryId?: string; version?: TextVersion },
) {
  if (articleId) return articleItem(context, articleId, undefined, version)
  if (summaryId) return summaryItem(context, summaryId)
  throw new UserError('Name an article or a summary.')
}

/** Everything bookmarked, noted or summarized after a point in time, oldest first. */
export async function filesSince(
  context: Context,
  since: number,
  limit: number,
): Promise<{ files: MarkdownFile[]; until: number; more: boolean }> {
  const settings = await readSettings(context.db, context.userId)
  const read = (from: string, time: number, end: string) =>
    context.db.all<{ kind: 'article' | 'summary'; id: string; time: number }>(
      `SELECT 'article' AS kind, m.article_id AS id, m.saved_at AS time FROM marks m JOIN articles a ON a.id = m.article_id
        WHERE ${mayLeave('a', 'm.user_id')} AND m.user_id = ? AND m.saved_at ${from} ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)
      UNION ALL SELECT 'summary', y.id, y.created_at FROM summaries y WHERE ${mayTell('y', 'y.user_id')} AND y.user_id = ?
        AND y.created_at ${from} ? AND y.deleted = 0 AND y.kind <> 'visit'
      ORDER BY time ${end}`,
      [context.userId, time, context.userId, time],
    )
  let rows = await read('>', since, `LIMIT ${limit}`)
  const last = rows.at(-1)
  const more = rows.length === limit
  // An import saves many articles at the same moment. They must not be split over two answers.
  if (more && last)
    rows = [...rows.filter(({ time }) => time < last.time), ...(await read('=', last.time, ''))]
  const files: MarkdownFile[] = []
  for (const { kind, id } of rows) {
    if (kind === 'article') files.push((await articleItem(context, id, settings)).file)
    else if (settings.markdown.summaries)
      files.push((await summaryItem(context, id, settings)).file)
  }
  return { files, until: rows.at(-1)?.time ?? since, more }
}

/** On a server everyone shares one disk, so each member writes below a folder with their own name. */
export async function folderOf({ db, userId, host }: Context, folder: string): Promise<string> {
  if (host.kind !== 'server') return folder
  const inside = folder.split('/').filter((part) => part && !/^\.+$/.test(part))
  const user = await first<{ name: string; role: string }>(
    db,
    'SELECT name, role FROM users WHERE id = ?',
    [userId],
  )
  if (user?.role === 'member') inside.unshift('people', fileName(user.name))
  return inside.join('/')
}
