import { articleCommands } from './commands/articles.ts'
import { toMarkdown } from './content/markdown.ts'
import { parseContent } from './content/nodes.ts'
import type { Context } from './context.ts'
import { first } from './db.ts'
import { readSettings, readValue, type Settings, writeValue } from './settings.ts'
import { getSummary } from './summaries.ts'

/** A Markdown file for a notes app. The path has no leading slash. */
export interface MarkdownFile {
  path: string
  content: string
  /** The article or summary it was made from. */
  source: { kind: 'article' | 'summary'; id: string }
}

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

/** Removes what Windows, macOS, Android or Obsidian links do not allow in a file name. */
export function fileName(title: string): string {
  const name = title
    .replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
  return ([...name].slice(0, 100).join('').trim() || 'Untitled').replace(
    /^(con|prn|aux|nul|com\d|lpt\d)$/i,
    '$1_',
  )
}

const isoDay = (time: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeZone }).format(time)
const tagName = (text: string) =>
  text
    .trim()
    .replace(/^#/, '')
    .replace(/[^\p{L}\p{N}/_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')

export async function articleFile(
  context: Context,
  id: string,
  settings?: Settings,
): Promise<MarkdownFile> {
  const { markdown, timeZone } = settings ?? (await readSettings(context.db, context.userId))
  const article = await articleCommands['articles.get'].run(context, { id })
  const body = markdown.fullText
    ? toMarkdown(parseContent(article.content, article.url))
    : article.excerpt
  const { change } = article
  const front = frontMatter({
    title: article.title,
    original_title: change?.title && !change.hidden ? change.originalTitle : undefined,
    source: article.url,
    author: article.author,
    publisher: article.feedTitle,
    published: isoDay(article.publishedAt, timeZone),
    saved: isoDay(context.now(), timeZone),
    tags: [
      ...new Set([...markdown.tags, ...article.tags.slice(0, 5)].map(tagName).filter(Boolean)),
    ],
    ai_model: article.ai.title || article.ai.excerpt ? change?.model : undefined,
  })
  const parts = [
    front,
    `# ${article.title}`,
    article.url ? `[${article.feedTitle}](${article.url})` : article.feedTitle,
    article.noteText && `## Note\n\n${article.noteText}`,
    article.noteText && '## Article',
    body,
  ]
  return {
    path: `Articles/${isoDay(article.publishedAt, timeZone)} ${fileName(article.title)}.md`,
    content: `${parts.filter(Boolean).join('\n\n')}\n`,
    source: { kind: 'article', id },
  }
}

export async function summaryFile(
  context: Context,
  id: string,
  settings?: Settings,
): Promise<MarkdownFile> {
  const { markdown, timeZone } = settings ?? (await readSettings(context.db, context.userId))
  const summary = await getSummary(context, id)
  const day = isoDay(summary.endsAt, timeZone)
  const front = frontMatter({
    title: summary.title,
    date: day,
    kind: summary.kind,
    topic: summary.topic,
    articles: summary.articles,
    tags: [...new Set([...markdown.tags, 'summary'].map(tagName).filter(Boolean))],
    ai_model: summary.model,
  })
  const sources = summary.sources.map(
    (source, index) =>
      `${index + 1}. ${source.url ? `[${source.title.replace(/[[\]]/g, '')}](${source.url})` : source.title} (${source.outlet})`,
  )
  return {
    path: `Summaries/${day} ${fileName(summary.title)}.md`,
    content: `${[front, `# ${summary.title}`, summary.content, sources.length > 0 && `## Sources\n\n${sources.join('\n')}`].filter(Boolean).join('\n\n')}\n`,
    source: { kind: 'summary', id },
  }
}

/** Everything bookmarked, noted or summarized after a point in time, oldest first. */
export async function filesSince(
  context: Context,
  since: number,
  limit = 50,
): Promise<{ files: MarkdownFile[]; until: number; more: boolean }> {
  const settings = await readSettings(context.db, context.userId)
  const read = (from: string, time: number, end: string) =>
    context.db.all<{ kind: 'article' | 'summary'; id: string; time: number }>(
      `SELECT 'article' AS kind, m.article_id AS id, m.updated_at AS time FROM marks m JOIN articles a ON a.id = m.article_id
        WHERE m.user_id = ? AND m.updated_at ${from} ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)
      UNION ALL SELECT 'summary', id, created_at FROM summaries WHERE user_id = ? AND created_at ${from} ? AND deleted = 0 AND kind <> 'visit'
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
  for (const row of rows) {
    if (row.kind === 'article') files.push(await articleFile(context, row.id, settings))
    else if (settings.markdown.summaries) files.push(await summaryFile(context, row.id, settings))
  }
  return { files, until: rows.at(-1)?.time ?? since, more }
}

interface Progress {
  since: number
  error?: string
}

/** On a server everyone shares one disk, so each member writes below a folder with their own name. */
async function folderOf({ db, userId, host }: Context, folder: string): Promise<string> {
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

/** Writes new files into the chosen folder and sends them to the webhook. Each target keeps its own place. */
export async function saveFiles(context: Context): Promise<void> {
  const { db, userId, host, http, now } = context
  const { markdown } = await readSettings(db, userId)
  const targets: [key: string, address: string, send: (file: MarkdownFile) => Promise<void>][] = []
  const { files } = host
  if (markdown.folder && files) {
    const folder = await folderOf(context, markdown.folder)
    targets.push([
      `device:folder:${markdown.folder}`,
      markdown.folder,
      (file) => files.write(folder, file.path, file.content),
    ])
  }
  if (markdown.webhook && host.kind !== 'browser') {
    targets.push([
      `device:webhook:${markdown.webhook}`,
      markdown.webhook,
      async (file) => {
        const response = await http(markdown.webhook, {
          method: 'POST',
          own: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: file.source.kind,
            id: file.source.id,
            path: file.path,
            markdown: file.content,
          }),
        })
        if (!response.ok) throw new Error(`The webhook answered with error ${response.status}.`)
      },
    ])
  }
  for (const [key, , send] of targets) {
    const progress = (await readValue<Progress>(db, userId, key)) ?? { since: 0 }
    const { files, until } = await filesSince(context, progress.since)
    if (files.length === 0 && until === progress.since) continue
    let error: string | undefined
    try {
      for (const file of files) await send(file)
    } catch (reason) {
      error = reason instanceof Error ? reason.message : String(reason)
    }
    const { sql, params } = writeValue(
      userId,
      key,
      { since: error ? progress.since : until, error },
      now(),
    )
    await db.run(sql, params)
  }
}

export async function savingState(
  context: Context,
): Promise<{ folderError?: string; webhookError?: string }> {
  const { markdown } = await readSettings(context.db, context.userId)
  const errorOf = async (kind: string, address: string) =>
    address
      ? (await readValue<Progress>(context.db, context.userId, `device:${kind}:${address}`))?.error
      : undefined
  return {
    folderError: await errorOf('folder', markdown.folder),
    webhookError: await errorOf('webhook', markdown.webhook),
  }
}
