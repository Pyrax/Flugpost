import { z } from 'zod'
import { extractArticle } from '../content/extract.ts'
import { toHtml } from '../content/html.ts'
import { parseContent } from '../content/nodes.ts'
import { readingMinutes } from '../content/text.ts'
import { teaserWords, textOf } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { chunk, type Db, first, marks, type Value } from '../db.ts'
import { mayOpen, mayShow } from '../http.ts'
import { findsOnlyKept, searchHelp, searchSql } from '../search.ts'
import { readSettings } from '../settings.ts'

export interface ArticleRow {
  id: string
  feedId: string
  url: string | null
  title: string
  excerpt: string
  author: string | null
  imageUrl: string | null
  lang: string | null
  words: number
  publishedAt: number
  fetchedAt: number
  storyId: string
  read: boolean
  bookmarked: boolean
  note: boolean
  /** How long it takes to read. Unknown when the feed sent only a teaser and nobody has loaded the rest. */
  minutes: number | null
  /** Which parts were written by AI. The originals are always kept. */
  ai: { title: boolean; excerpt: boolean }
  /** The same story from other feeds, newest first. */
  others: { id: string; feedId: string; title: string; publishedAt: number }[]
}

export interface Article extends ArticleRow {
  content: string
  /** True when the content was loaded from the website because the feed only sent a teaser. */
  full: boolean
  /** Whether the website has more text. It is unlikely when it had none for the last articles of this feed. */
  more: 'likely' | 'unlikely' | 'no'
  /** What the feed sent, when the content is the whole article from the website. */
  teaser?: string
  tags: string[]
  feedTitle: string
  siteUrl: string | null
  noteText: string
  bookmarkedAt: number | null
  /** Everything needed to compare the AI version with the original. */
  change?: AiChange
}

export interface AiChange {
  title: string | null
  excerpt: string | null
  /** The article rewritten by AI, as Markdown. */
  content: string | null
  originalTitle: string
  originalExcerpt: string
  reason: string | null
  model: string
  prompt: string
  contentModel: string | null
  contentPrompt: string | null
  hidden: boolean
  createdAt: number
}

const columns = `a.id, a.feed_id AS feedId, a.url, coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
  a.author, a.image_url AS imageUrl, a.lang, a.words, a.published_at AS publishedAt, a.fetched_at AS fetchedAt,
  a.story_id AS storyId, ifnull(m.read, 0) AS read, m.bookmarked_at IS NOT NULL AS bookmarked, m.note IS NOT NULL AS note,
  t.title IS NOT NULL AS aiTitle, t.excerpt IS NOT NULL AS aiExcerpt,
  CASE WHEN a.words >= ${teaserWords} OR a.full_content IS NOT NULL OR a.is_whole = 1 THEN a.words ELSE a.whole_words END AS wholeWords`

const aiJoin = 'LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0'

type RawRow = Omit<ArticleRow, 'read' | 'bookmarked' | 'note' | 'ai' | 'others' | 'minutes'> & {
  wholeWords: number | null
  read: number
  bookmarked: number
  note: number
  aiTitle: number
  aiExcerpt: number
}

const scope = z.object({
  view: z.enum(['all', 'unread', 'bookmarks', 'alerts']).default('all'),
  feedId: z.string().optional(),
  folderId: z.string().optional(),
  query: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(`Search in titles, texts and names of outlets. ${searchHelp}`),
})
type Scope = z.output<typeof scope>

/** The WHERE part of a list, for the article alias `a` and its marks alias `m`. */
function where(input: Scope, a = 'a', m = 'm'): { sql: string; params: Value[] } {
  const parts = [`ifnull(${m}.muted, 0) = 0`]
  if (findsKept(input))
    parts.push(
      `(s_${a}.feed_id IS NOT NULL OR ${m}.bookmarked_at IS NOT NULL OR ${m}.note IS NOT NULL)`,
    )
  const params: Value[] = []
  if (input.view === 'unread') parts.push(`ifnull(${m}.read, 0) = 0`)
  if (input.view === 'bookmarks') parts.push(`${m}.bookmarked_at IS NOT NULL`)
  if (input.view === 'alerts') {
    parts.push(
      `${a}.id IN (SELECT article_id FROM notices WHERE user_id = ? AND kind = 'alert' AND status IN ('new', 'seen', 'held'))`,
    )
    params.push('$user')
  }
  if (input.feedId) {
    parts.push(`${a}.feed_id = ?`)
    params.push(input.feedId)
  }
  if (input.folderId) {
    parts.push(
      `${a}.feed_id IN (SELECT feed_id FROM subscriptions WHERE user_id = ? AND folder_id = ? AND deleted = 0)`,
    )
    params.push('$user', input.folderId)
  }
  const search = input.query ? searchSql(input.query, a, m) : undefined
  if (search?.sql) {
    parts.push(search.sql)
    params.push(...search.params)
  }
  return { sql: parts.join(' AND '), params }
}

/** Lists of everything go through the articles by date, which stays fast with a hundred thousand of them. */
const isWhole = ({ view, feedId, folderId, query }: Scope) =>
  (view === 'all' || view === 'unread') && !feedId && !folderId && !query

/** What a person kept stays after its feed is removed. */
const isKept = ({ view, query }: Scope) =>
  view === 'bookmarks' || Boolean(query && findsOnlyKept(query))

/** A search through everything also finds what was kept from feeds that are gone. */
const findsKept = (input: Scope) =>
  !isKept(input) && Boolean(input.query) && input.view === 'all' && !input.feedId && !input.folderId

const joins = (input: Scope, a = 'a', m = 'm') =>
  `${
    isKept(input)
      ? ''
      : `${isWhole(input) ? 'CROSS ' : findsKept(input) ? 'LEFT ' : ''}JOIN subscriptions s_${a} ON s_${a}.user_id = ? AND s_${a}.feed_id = ${a}.feed_id AND s_${a}.deleted = 0`
  } LEFT JOIN marks ${m} ON ${m}.user_id = ? AND ${m}.article_id = ${a}.id`

const joinParams = (input: Scope, userId: string): Value[] =>
  isKept(input) ? [userId] : [userId, userId]

const list = command({
  summary: 'List articles, newest first. Returns titles and excerpts, not full texts.',
  effect: 'read',
  input: scope.extend({
    limit: z.number().int().min(1).max(200).default(50),
    cursor: z.string().optional().describe('The cursor of the previous page'),
    since: z
      .number()
      .int()
      .optional()
      .describe('Only articles published after this time in milliseconds'),
    arrivedSince: z
      .number()
      .int()
      .optional()
      .describe('Only articles that arrived here after this time in milliseconds'),
    savedSince: z
      .number()
      .int()
      .optional()
      .describe('Only articles with a bookmark or a note from after this time in milliseconds'),
  }),
  async run({ db, userId, now }, input) {
    const { order, mergeStories } = await readSettings(db, userId)
    const oldest = order === 'oldest'
    const filter = where(input)
    // What was saved stays, also when the feed is gone.
    const from = input.savedSince ? { ...input, view: 'bookmarks' as const } : input
    const params: Value[] = [...joinParams(from, userId), userId, ...filter.params]
    let sql = `SELECT ${columns} FROM articles a ${joins(from)} ${aiJoin} WHERE ${filter.sql}`
    if (input.savedSince) {
      sql += ' AND m.saved_at > ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)'
      params.push(input.savedSince)
    }
    if (input.since) {
      sql += ' AND a.published_at > ?'
      params.push(input.since)
    }
    if (input.arrivedSince) {
      sql += ' AND a.fetched_at > ?'
      params.push(input.arrivedSince)
    }
    const merge = mergeStories && !input.feedId && !input.query && from.view !== 'bookmarks'
    if (merge) {
      // Show a story once, through its newest article in this list.
      const inner = where(input, 'b', 'n')
      // Naming "m" makes SQLite look at the read mark first, which is much cheaper than looking for the whole story.
      sql += ` AND NOT EXISTS (SELECT 1 FROM articles b ${joins(input, 'b', 'n')} WHERE b.story_id = a.story_id
        AND (m.article_id IS NULL OR 1) AND ${inner.sql}
        AND (b.published_at > a.published_at OR (b.published_at = a.published_at AND b.id < a.id)))`
      params.push(...joinParams(input, userId), ...inner.params)
    }
    if (input.cursor) {
      const [time = '0', id = ''] = input.cursor.split(':')
      const past = oldest ? '>' : '<'
      sql += ` AND (a.published_at ${past} ? OR (a.published_at = ? AND a.id > ?))`
      params.push(Number(time), Number(time), id)
    }
    sql += ` ORDER BY a.published_at ${oldest ? 'ASC' : 'DESC'}, a.id LIMIT ?`
    params.push(input.limit + 1)
    const rows = await db.all<RawRow>(
      sql,
      params.map((value) => (value === '$user' ? userId : value)),
    )
    const page = rows.slice(0, input.limit).map(toRow)
    if (merge) await attachOthers({ db, userId }, page)
    const last = page.at(-1)
    return {
      articles: page,
      cursor: rows.length > input.limit && last ? `${last.publishedAt}:${last.id}` : undefined,
      loadedAt: now(),
    }
  },
})

const top = command({
  summary:
    'The stories of the last two days that matter most: new ones that many outlets report on come first',
  effect: 'read',
  input: z.object({ limit: z.number().int().min(1).max(50).default(12) }),
  async run({ db, userId, now }, { limit }) {
    const time = now()
    const best = await db.all<{ id: string; newest: number }>(
      `SELECT a.id, max(a.published_at) AS newest FROM articles a ${joins({ view: 'all' })}
        WHERE ifnull(m.muted, 0) = 0 AND a.published_at > ? GROUP BY a.story_id
        ORDER BY (1 + 0.55 * (count(DISTINCT a.feed_id) - 1)) * (1 + 0.6 * (count(a.image_url) > 0))
          * (1 - 0.65 * (sum(ifnull(m.read, 0)) = count(*))) / (1 + (? - newest) / 36000000.0) DESC LIMIT ?`,
      [userId, userId, time - 2 * 86_400_000, time, limit],
    )
    if (best.length === 0) return []
    const rows = await db.all<RawRow>(
      `SELECT ${columns} FROM articles a LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id ${aiJoin}
        WHERE a.id IN (${marks(best.length)}) ORDER BY a.published_at DESC, a.id`,
      [userId, userId, ...best.map(({ id }) => id)],
    )
    const page = rows.map(toRow)
    await attachOthers({ db, userId }, page)
    return page
  },
})

const toRow = ({ aiTitle, aiExcerpt, wholeWords, ...row }: RawRow): ArticleRow => ({
  ...row,
  minutes: wholeWords ? readingMinutes(wholeWords) : null,
  read: Boolean(row.read),
  bookmarked: Boolean(row.bookmarked),
  note: Boolean(row.note),
  ai: { title: Boolean(aiTitle), excerpt: Boolean(aiExcerpt) },
  others: [],
})

async function attachOthers({ db, userId }: Pick<Context, 'db' | 'userId'>, page: ArticleRow[]) {
  const byStory = new Map(page.map((article) => [article.storyId, article]))
  for (const stories of chunk([...byStory.keys()])) {
    const rows = await db.all<ArticleRow['others'][number] & { storyId: string }>(
      `SELECT a.id, a.feed_id AS feedId, coalesce(t.title, a.title) AS title, a.published_at AS publishedAt,
        a.story_id AS storyId FROM articles a
        JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
        LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id ${aiJoin}
        WHERE a.story_id IN (${marks(stories.length)}) AND ifnull(m.muted, 0) = 0 ORDER BY a.published_at DESC`,
      [userId, userId, userId, ...stories],
    )
    for (const { storyId, ...other } of rows) {
      const article = byStory.get(storyId)
      if (article && article.id !== other.id) article.others.push(other)
    }
  }
}

/** After this many articles in a row without more text on the website, the next one most likely has no more either. */
const enoughWithoutMore = 3

const get = command({
  summary: 'Read one article with its full text',
  effect: 'read',
  input: z.object({ id: z.string() }),
  async run({ db, userId, host }, { id }): Promise<Article> {
    const row = await first<
      RawRow & {
        content: string
        fullContent: string | null
        isOutdated: number
        isWhole: number
        withoutMore: number
        tags: string
        feedTitle: string
        siteUrl: string | null
        noteText: string | null
        bookmarkedAt: number | null
        feedUrl: string
      }
    >(
      db,
      `SELECT ${columns}, a.content, a.full_content AS fullContent, a.full_outdated AS isOutdated, a.is_whole AS isWhole,
        f.without_more AS withoutMore, a.tags, coalesce(s.title, f.title) AS feedTitle,
        f.site_url AS siteUrl, f.url AS feedUrl, m.note AS noteText, m.bookmarked_at AS bookmarkedAt
        FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN subscriptions s ON s.user_id = ? AND s.feed_id = f.id
        LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id ${aiJoin}
        WHERE a.id = ? AND (s.deleted = 0 OR m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`,
      [userId, userId, userId, id],
    )
    if (!row) throw new UserError('This article is no longer available.', 404)
    const {
      fullContent,
      isOutdated,
      isWhole,
      withoutMore,
      content,
      tags,
      feedTitle,
      siteUrl,
      feedUrl,
      noteText,
      bookmarkedAt,
      ...rest
    } = row
    const article = toRow(rest)
    const [change] = await Promise.all([
      changeOf(db, userId, id),
      attachOthers({ db, userId }, [article]),
    ])
    const text = textOf({
      content,
      full: fullContent,
      isOutdated: isOutdated === 1,
      words: rest.words,
    })
    // Plugins and scripts get this too, and may put it into a page.
    const clean = (html: string) =>
      toHtml(parseContent(html, rest.url, (url) => mayShow(url, feedUrl, host)))
    const isFull = fullContent !== null && isOutdated === 0
    return {
      ...article,
      content: clean(text),
      teaser: text === content ? undefined : clean(content),
      full: isFull,
      more:
        isFull || isWhole === 1 ? 'no' : withoutMore >= enoughWithoutMore ? 'unlikely' : 'likely',
      tags: JSON.parse(tags),
      feedTitle,
      siteUrl,
      noteText: noteText ?? '',
      bookmarkedAt,
      change,
    }
  },
})

async function changeOf(db: Db, userId: string, id: string): Promise<AiChange | undefined> {
  const row = await first<Omit<AiChange, 'hidden'> & { hidden: number }>(
    db,
    `SELECT t.title, t.excerpt, t.content, a.title AS originalTitle, a.excerpt AS originalExcerpt, t.reason, t.model, t.prompt,
      t.content_model AS contentModel, t.content_prompt AS contentPrompt, t.hidden, t.created_at AS createdAt
      FROM ai_texts t JOIN articles a ON a.id = t.article_id WHERE t.user_id = ? AND t.article_id = ?`,
    [userId, id],
  )
  if (!row || (row.title === null && row.excerpt === null && row.content === null)) return undefined
  return { ...row, hidden: row.hidden === 1 }
}

const showOriginal = command({
  summary:
    'Show the original title and summary of an article instead of the AI version, or the other way round',
  effect: 'write',
  input: z.object({ id: z.string(), original: z.boolean() }),
  async run({ db, userId, changed }, { id, original }) {
    await db.run('UPDATE ai_texts SET hidden = ? WHERE user_id = ? AND article_id = ?', [
      Number(original),
      userId,
      id,
    ])
    changed('articles')
  },
})

const loadFull = command({
  summary: 'Load the full text of an article from its website, for feeds that only send a teaser',
  effect: 'write',
  input: z.object({ id: z.string() }),
  async run(context, { id }): Promise<Article> {
    const article = await get.run(context, { id })
    if (!article.url) throw new UserError('This article has no web address.')
    if (article.full) return article
    const feed = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE id = ?', [
      article.feedId,
    ])
    if (!mayOpen(article.url, feed?.url ?? ''))
      throw new UserError('This article links to an address on your own network.')
    const { host } = new URL(article.url)
    // Its links lead to a page that finds the article with a script, often behind a question about cookies.
    if (host === 'news.google.com')
      throw new UserError(
        'Google News only sends the headline. Open the article in the browser to read it.',
      )
    const response = await context.http(article.url).catch((error) => {
      if (error instanceof UserError) throw error
      throw new UserError(`${host} could not be reached.`)
    })
    if (response.status === 404 || response.status === 410)
      throw new UserError('The website has taken this article down.')
    if (!response.ok) throw new UserError(`${host} shows this article only in a browser.`)
    const full = extractArticle(response.text, response.url)
    if (!full || full.words < Math.max(60, article.words)) {
      if (article.more !== 'no')
        await context.db.batch([
          { sql: 'UPDATE articles SET is_whole = 1 WHERE id = ?', params: [id] },
          {
            sql: 'UPDATE feeds SET without_more = without_more + 1 WHERE id = ?',
            params: [article.feedId],
          },
        ])
      return { ...article, minutes: readingMinutes(article.words), more: 'no' }
    }
    await context.db.batch([
      {
        sql: 'UPDATE articles SET full_content = ?, full_outdated = 0, words = ? WHERE id = ?',
        params: [full.html, full.words, id],
      },
      { sql: 'UPDATE feeds SET without_more = 0 WHERE id = ?', params: [article.feedId] },
    ])
    const html = toHtml(
      parseContent(full.html, article.url, (url) => mayShow(url, feed?.url ?? '', context.host)),
    )
    return {
      ...article,
      content: html,
      teaser: article.teaser ?? article.content,
      words: full.words,
      minutes: readingMinutes(full.words),
      full: true,
      more: 'no',
    }
  },
})

/** The whole text where a feed sent only a teaser, for what would be of little use with the teaser alone. */
export async function wholeArticle(context: Context, id: string): Promise<Article> {
  const article = await get.run(context, { id })
  if (article.more === 'no' || article.words >= teaserWords || !article.url) return article
  return loadFull.run(context, { id }).catch(() => article)
}

/** Someone can only mark what one of their feeds brought, or what they kept. It takes the person twice. */
const isReachable = `(EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = ? AND s.feed_id = a.feed_id)
  OR EXISTS (SELECT 1 FROM marks k WHERE k.user_id = ? AND k.article_id = a.id))`

export async function assertKnown({ db, userId }: Pick<Context, 'db' | 'userId'>, id = '') {
  if (
    !(await first(db, `SELECT 1 FROM articles a WHERE a.id = ? AND ${isReachable}`, [
      id,
      userId,
      userId,
    ]))
  )
    throw new UserError('This article is no longer available.', 404)
}

const mark = command({
  summary: 'Mark articles as read or unread, or add and remove bookmarks',
  effect: 'write',
  input: z.object({
    ids: z.array(z.string()).min(1).max(500),
    read: z.boolean().optional(),
    bookmarked: z.boolean().optional(),
  }),
  async run({ db, userId, now, changed }, { ids, read, bookmarked }) {
    const time = now()
    const isRead = read !== undefined
    const isKept = bookmarked !== undefined
    if (!isRead && !isKept) return
    const sets: string[] = []
    if (isRead) sets.push('read = excluded.read', 'updated_at = excluded.updated_at')
    if (isKept)
      sets.push(
        'bookmarked_at = excluded.bookmarked_at',
        'bookmark_changed_at = excluded.bookmark_changed_at',
        ...(bookmarked
          ? ['saved_at = excluded.saved_at', 'muted = 0']
          : ['saved_at = CASE WHEN note IS NULL THEN NULL ELSE saved_at END']),
      )
    const saved = bookmarked ? time : null
    if (ids.length === 1) await assertKnown({ db, userId }, ids[0])
    await db.batch(
      ids.map((id) => ({
        sql: `INSERT INTO marks (user_id, article_id, read, bookmarked_at, saved_at, updated_at, bookmark_changed_at)
          SELECT ?, id, ?, ?, ?, ?, ? FROM articles a WHERE a.id = ? AND ${isReachable}
          ON CONFLICT (user_id, article_id) DO UPDATE SET ${sets.join(', ')}`,
        params: [
          userId,
          Number(read ?? false),
          saved,
          saved,
          isRead ? time : 0,
          isKept ? time : 0,
          id,
          userId,
          userId,
        ],
      })),
    )
    changed('articles')
  },
})

const markAllRead = command({
  summary: 'Mark every article in a list as read. Returns the ids so that it can be undone.',
  effect: 'write',
  input: scope.extend({
    before: z.number().int().optional().describe('Only articles fetched up to this time'),
  }),
  async run({ db, userId, now, changed }, { before, ...list }) {
    const filter = where(list)
    const time = now()
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM articles a ${joins(list)} WHERE ${filter.sql} AND ifnull(m.read, 0) = 0 AND a.fetched_at <= ?`,
      [
        ...joinParams(list, userId),
        ...filter.params.map((value) => (value === '$user' ? userId : value)),
        before ?? time,
      ],
    )
    for (const part of chunk(rows)) {
      await db.batch(
        part.map(({ id }) => ({
          sql: `INSERT INTO marks (user_id, article_id, read, updated_at) VALUES (?, ?, 1, ?)
            ON CONFLICT (user_id, article_id) DO UPDATE SET read = 1, updated_at = excluded.updated_at`,
          params: [userId, id, time],
        })),
      )
    }
    if (rows.length > 0) changed('articles')
    return { ids: rows.map((row) => row.id) }
  },
})

const track = command({
  summary:
    'Remember that an article was opened and how long it was read. Used only for your own statistics.',
  effect: 'write',
  input: z.object({ id: z.string(), seconds: z.number().min(0).max(3600).default(0) }),
  async run(context, { id, seconds }) {
    await assertKnown(context, id)
    const { db, userId, now } = context
    await db.run(
      `INSERT INTO marks (user_id, article_id, opened_at, seconds, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (user_id, article_id) DO UPDATE SET opened_at = coalesce(marks.opened_at, excluded.opened_at),
        seconds = marks.seconds + excluded.seconds, updated_at = excluded.updated_at`,
      [userId, id, now(), Math.round(seconds), now()],
    )
  },
})

export const articleCommands = {
  'articles.list': list,
  'articles.top': top,
  'articles.get': get,
  'articles.loadFull': loadFull,
  'articles.mark': mark,
  'articles.markAllRead': markAllRead,
  'articles.track': track,
  'articles.showOriginal': showOriginal,
}
