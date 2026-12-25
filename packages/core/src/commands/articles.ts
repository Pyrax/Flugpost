import { z } from 'zod'
import { type Style, styleOf } from '../ai/rewrite.ts'
import { restOf, translationFor } from '../ai/translate.ts'
import { toHtml } from '../content/html.ts'
import { parseContent } from '../content/nodes.ts'
import { readingMinutes } from '../content/text.ts'
import { teaserWords, textOf } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { type Db, first, type Put, parameters } from '../db.ts'
import { mayShow } from '../http.ts'
import { allowedBy, isMail, isNoMail, mayLeave } from '../mail/privacy.ts'
import { isReachable } from '../readers.ts'
import { assertThere, findsOnlyKept, searchHelp, searchSql } from '../search.ts'
import { readSettings, type Settings } from '../settings.ts'
import { editedAt, hereAt, readTextAt, sameTextAt } from '../versions.ts'

export interface ArticleRow {
  id: string
  feedId: string
  /** Also of a feed that is gone, because what a person kept stays. */
  feedTitle: string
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
  /** When the words of its title or text last changed here. The older ones are kept, see `articles.versions`. */
  editedAt: number | null
  /** This person has last read an older text of it. */
  editedSinceRead: boolean
  /** The same story from other feeds, newest first. */
  others: { id: string; feedId: string; title: string; publishedAt: number }[]
}

export interface Article extends ArticleRow {
  content: string
  /** True when the content was loaded from the website because the feed only sent a teaser. */
  full: boolean
  /** The feed gave the article a later date after that, or sends less of it now. The website may have changed it. */
  stale: boolean
  /** Since when this text is known. Before `editedAt` when only another device has the newest one. */
  textAt: number
  /** Whether the website has more text. It is unlikely when it had none for the last articles of this feed. */
  more: 'likely' | 'unlikely' | 'no'
  /** What the feed sent, when the content is the whole article from the website. */
  teaser?: string
  tags: string[]
  siteUrl: string | null
  noteText: string
  bookmarkedAt: number | null
  /** For an email: whether an AI and connected services may have it, and whether its pictures are loaded at once. */
  mail?: { outside: boolean; pictures: boolean }
  /** Everything needed to compare the AI version with the original. */
  change?: AiChange
  /** Whether the person wants the original in place of what an AI wrote. Unknown until they have chosen once. */
  original?: boolean
  /** The language it, or its rest, is to be translated into as soon as someone opens it, see articles.translate. */
  translateInto?: string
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
  /** What was asked for. */
  style?: Style
  /** It says the same as the article in another language. */
  isTranslation: boolean
  /** The whole article came after its beginning was translated. */
  lacksRest: boolean
  /** The website has edited the article after its content was written. */
  isOutdated: boolean
  hidden: boolean
  createdAt: number
}

const columnsFor = (user: string) => `a.id, a.feed_id AS feedId, a.url,
  (SELECT coalesce(x.title, f.title) FROM feeds f LEFT JOIN subscriptions x ON x.feed_id = f.id AND x.user_id = ${user} WHERE f.id = a.feed_id) AS feedTitle, coalesce(t.title, a.title) AS title, coalesce(t.excerpt, a.excerpt) AS excerpt,
  a.author, a.image_url AS imageUrl, a.lang, a.words, a.published_at AS publishedAt, a.fetched_at AS fetchedAt,
  a.story_id AS storyId, ifnull(m.read, 0) AS read, m.bookmarked_at IS NOT NULL AS bookmarked, m.note IS NOT NULL AS note,
  t.title IS NOT NULL AS aiTitle, t.excerpt IS NOT NULL AS aiExcerpt,
  ${editedAt('a', 'm')} AS editedAt, CASE WHEN m.opened_at IS NOT NULL THEN ${readTextAt('m')} END AS readAt,
  CASE WHEN a.words >= ${teaserWords} OR a.full_content IS NOT NULL OR a.is_whole = 1 THEN a.words ELSE a.whole_words END AS wholeWords`

const aiJoin = (user: string) =>
  `LEFT JOIN ai_texts t ON t.user_id = ${user} AND t.article_id = a.id AND t.hidden = 0`

type RawRow = Omit<
  ArticleRow,
  'read' | 'bookmarked' | 'note' | 'ai' | 'others' | 'minutes' | 'editedSinceRead'
> & {
  /** What a list is sorted by. */
  place?: number
  /** As JSON, and only where a story is shown once. */
  others?: string
  wholeWords: number | null
  read: number
  bookmarked: number
  note: number
  aiTitle: number
  aiExcerpt: number
  /** Since when the text is known that this person has read last. Only for an article that was opened. */
  readAt: number | null
}

/**
 * Adds the same stories from other feeds to a page. They come in one answer with it, because a second question would take
 * a phone longer than both. The page is a query of its own, so that only what is shown is looked for.
 */
const withOthers = (
  userId: string,
  put: Put,
  page: () => string,
  order: 'ASC' | 'DESC' = 'DESC',
) => `SELECT p.*,
  (SELECT json_group_array(json_object('id', o.id, 'feedId', o.feed_id, 'title', coalesce(w.title, o.title), 'publishedAt', o.published_at))
    FROM articles o CROSS JOIN subscriptions x ON x.user_id = ${put(userId)} AND x.feed_id = o.feed_id AND x.deleted = 0
    LEFT JOIN marks k ON k.user_id = ${put(userId)} AND k.article_id = o.id
    LEFT JOIN ai_texts w ON w.user_id = ${put(userId)} AND w.article_id = o.id AND w.hidden = 0
    WHERE o.story_id = p.storyId AND o.id <> p.id AND ifnull(k.muted, 0) = 0) AS others
  FROM (${page()}) p ORDER BY p.publishedAt ${order}, p.id`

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
type Scope = z.output<typeof scope> & { savedSince?: number; ids?: string[]; isForOthers?: boolean }

/** The WHERE part of a list, for the article alias `a` and its marks alias `m`. */
function where(input: Scope, userId: string, put: Put, a = 'a', m = 'm'): string {
  const { view, feedId, folderId, query, ids, isForOthers } = input
  return [
    ids && `${a}.id IN (SELECT value FROM json_each(${put(JSON.stringify(ids))}))`,
    isForOthers && mayLeave(a, put(userId)),
    `ifnull(${m}.muted, 0) = 0`,
    findsKept(input) &&
      `(s_${a}.feed_id IS NOT NULL OR ${m}.bookmarked_at IS NOT NULL OR ${m}.note IS NOT NULL)`,
    view === 'unread' && `ifnull(${m}.read, 0) = 0`,
    // The same as IS NOT NULL, but with that SQLite would go through all articles, because of the LEFT JOIN.
    view === 'bookmarks' && `${m}.bookmarked_at >= 0`,
    view === 'alerts' &&
      `${a}.id IN (SELECT article_id FROM notices WHERE user_id = ${put(userId)} AND kind = 'alert' AND status IN ('new', 'seen', 'held', 'unsure'))`,
    feedId && `${a}.feed_id = ${put(feedId)}`,
    // The plus keeps SQLite on the way by date, which ends as soon as the page is full.
    folderId &&
      `+${a}.feed_id IN (SELECT feed_id FROM subscriptions WHERE user_id = ${put(userId)} AND folder_id = ${put(folderId)} AND deleted = 0)`,
    query && searchSql(query, userId, put, a, m),
  ]
    .filter(Boolean)
    .join(' AND ')
}

/** These lists go through the articles by date, which stays fast with a hundred thousand of them. */
const isByDate = ({ view, feedId }: Scope) => view !== 'bookmarks' && !feedId

/** What a person kept stays after its feed is removed. */
const isKept = ({ view, query, savedSince }: Scope) =>
  view === 'bookmarks' || Boolean(savedSince || (query && findsOnlyKept(query)))

/** A search through everything also finds what was kept from feeds that are gone. */
const findsKept = (input: Scope) =>
  !isKept(input) && Boolean(input.query) && input.view === 'all' && !input.feedId && !input.folderId

/** Whether an article was read is in the index already, so nobody opens thousands of marks to find a few unread ones. */
const joins = (input: Scope, userId: string, put: Put, a = 'a', m = 'm') =>
  `${
    // All that was kept has a mark. So SQLite begins with those few and not with all articles.
    isKept(input)
      ? `JOIN marks ${m}`
      : `${findsKept(input) ? 'LEFT ' : isByDate(input) ? 'CROSS ' : ''}JOIN subscriptions s_${a} ON s_${a}.user_id = ${put(userId)} AND s_${a}.feed_id = ${a}.feed_id AND s_${a}.deleted = 0
        LEFT JOIN marks ${m} INDEXED BY marks_state`
  } ON ${m}.user_id = ${put(userId)} AND ${m}.article_id = ${a}.id`

const listInput = scope.extend({
  ids: z.array(z.string()).max(200).optional().describe('Only these articles'),
  order: z.enum(['newest', 'oldest']).optional().describe('Leave out for the one of the settings'),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: z.string().optional().describe('The cursor of the previous page'),
  since: z
    .number()
    .int()
    .optional()
    .describe('Only articles published after this time in milliseconds'),
  until: z
    .number()
    .int()
    .optional()
    .describe('Only articles published up to this time in milliseconds'),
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
})

type Wishes = Pick<Settings, 'order' | 'mergeStories'>
/** What each person wanted the last time. */
const wishes = new WeakMap<Db, Map<string, Wishes>>()

const list = command({
  summary:
    'List articles, newest first. Bookmarks begin with what was saved last. Returns titles and excerpts, not full texts.',
  effect: 'read',
  input: listInput,
  check: assertThere,
  async run({ db, userId, now, isForOthers }, sent) {
    const input = { ...sent, isForOthers }
    const known = wishes.get(db) ?? new Map<string, Wishes>()
    wishes.set(db, known)
    // Settings rarely change, so the list is asked for together with them. If they did, it is asked for again.
    const guess = known.get(userId) ?? { order: 'newest', mergeStories: true }
    const page = (wish: Wishes) =>
      readPage(db, userId, input, { ...wish, order: input.order ?? wish.order })
    const [{ order, mergeStories }, early] = await Promise.all([
      readSettings(db, userId),
      page(guess),
    ])
    known.set(userId, { order, mergeStories })
    const isRight = guess.order === order && guess.mergeStories === mergeStories
    const rows = isRight ? early : await page({ order, mergeStories })
    const last = rows.length > input.limit ? rows[input.limit - 1] : undefined
    return {
      articles: rows.slice(0, input.limit).map(toRow),
      cursor: last && `${last.place}:${last.id}`,
      loadedAt: now(),
    }
  },
})

/** One article more than the page holds, which tells whether there is another page. */
function readPage(
  db: Db,
  userId: string,
  input: z.output<typeof listInput> & Scope,
  { order, mergeStories }: Wishes,
): Promise<RawRow[]> {
  const [way, past] = order === 'oldest' ? (['ASC', '>'] as const) : (['DESC', '<'] as const)
  const { params, put } = parameters()
  const isMerged = mergeStories && !input.feedId && !input.query && !input.ids && !isKept(input)
  const place = input.view === 'bookmarks' ? 'm.bookmarked_at' : 'a.published_at'
  const page = () => {
    let sql = `SELECT ${columnsFor(put(userId))}, ${place} AS place FROM articles a ${joins(input, userId, put)} ${aiJoin(put(userId))}
      WHERE ${where(input, userId, put)}`
    if (input.savedSince)
      sql += ` AND m.saved_at > ${put(input.savedSince)} AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`
    if (input.since) sql += ` AND a.published_at > ${put(input.since)}`
    if (input.until) sql += ` AND a.published_at <= ${put(input.until)}`
    if (input.arrivedSince) sql += ` AND a.fetched_at > ${put(input.arrivedSince)}`
    // Show a story once, through its newest article in this list.
    // Naming "m" makes SQLite look at the read mark first, which is much cheaper than looking for the whole story.
    if (isMerged)
      sql += ` AND NOT EXISTS (SELECT 1 FROM articles b ${joins(input, userId, put, 'b', 'n')} WHERE b.story_id = a.story_id
        AND (m.article_id IS NULL OR 1) AND ${where(input, userId, put, 'b', 'n')}
        ${input.until ? `AND b.published_at <= ${put(input.until)}` : ''}
        AND (b.published_at > a.published_at OR (b.published_at = a.published_at AND b.id < a.id)))`
    if (input.cursor) {
      const [time = '0', id = ''] = input.cursor.split(':')
      // The first condition leads SQLite right to the place, so that a page far down is as fast as the first one.
      sql += ` AND ${place} ${past}= ${put(Number(time))} AND (${place} ${past} ${put(Number(time))} OR a.id > ${put(id)})`
    }
    return `${sql} ORDER BY ${place} ${way}, a.id LIMIT ${put(input.limit + 1)}`
  }
  return db.all<RawRow>(isMerged ? withOthers(userId, put, page, way) : page(), params)
}

const top = command({
  summary:
    'The stories of the last two days that matter most: new ones that many outlets report on come first',
  effect: 'read',
  input: z.object({ limit: z.number().int().min(1).max(50).default(12) }),
  async run({ db, userId, now }, { limit }) {
    const { params, put } = parameters()
    // From feed to feed, because a server pays for each row, and looking up the feed of each article nearly doubles them.
    const best = () => `SELECT a.id, max(a.published_at) AS newest FROM subscriptions s
      CROSS JOIN articles a ON a.feed_id = s.feed_id AND a.published_at > ${put(now() - 2 * 86_400_000)}
      LEFT JOIN marks m INDEXED BY marks_state ON m.user_id = s.user_id AND m.article_id = a.id
      WHERE s.user_id = ${put(userId)} AND s.deleted = 0 AND ifnull(m.muted, 0) = 0 AND ${isNoMail('a.feed_id')} GROUP BY +a.story_id
      ORDER BY (1 + 0.55 * (count(DISTINCT a.feed_id) - 1)) * (1 + 0.6 * (count(a.image_url) > 0))
        * (1 - 0.65 * (sum(ifnull(m.read, 0)) = count(*))) / (1 + (${put(now())} - newest) / 36000000.0) DESC, a.story_id LIMIT ${put(limit)}`
    const page =
      () => `SELECT ${columnsFor(put(userId))} FROM (${best()}) best CROSS JOIN articles a ON a.id = best.id
      LEFT JOIN marks m ON m.user_id = ${put(userId)} AND m.article_id = a.id ${aiJoin(put(userId))} LIMIT -1`
    const rows = await db.all<RawRow>(withOthers(userId, put, page), params)
    return rows.map(toRow)
  },
})

const toRow = ({
  aiTitle,
  aiExcerpt,
  readAt,
  wholeWords,
  place: _,
  others = '[]',
  ...row
}: RawRow): ArticleRow => ({
  ...row,
  minutes: wholeWords ? readingMinutes(wholeWords) : null,
  read: Boolean(row.read),
  bookmarked: Boolean(row.bookmarked),
  note: Boolean(row.note),
  ai: { title: Boolean(aiTitle), excerpt: Boolean(aiExcerpt) },
  editedSinceRead: readAt !== null && (row.editedAt ?? 0) > readAt,
  // They come in the order of their arrival, and articles of the same time stay in it.
  others: (JSON.parse(others) as ArticleRow['others']).sort(
    (a, b) => b.publishedAt - a.publishedAt,
  ),
})

/** After this many articles in a row without more text on the website, the next one most likely has no more either. */
const enoughWithoutMore = 3

const get = command({
  summary: 'Read one article with its full text',
  effect: 'read',
  input: z.object({ id: z.string() }),
  async run(context, { id }): Promise<Article> {
    const { db, userId, host } = context
    const { params, put } = parameters()
    const found =
      () => `SELECT ${columnsFor(put(userId))}, a.content, a.full_content AS fullContent, a.full_outdated AS isOutdated, a.is_whole AS isWhole,
      f.without_more AS withoutMore, a.tags, f.site_url AS siteUrl, f.url AS feedUrl, s.options, m.note AS noteText,
      m.bookmarked_at AS bookmarkedAt, iif(m.original_changed_at > 0, m.original, NULL) AS original, ${hereAt('a', 'm')} AS textAt
      FROM articles a JOIN feeds f ON f.id = a.feed_id LEFT JOIN subscriptions s ON s.user_id = ${put(userId)} AND s.feed_id = f.id
      LEFT JOIN marks m ON m.user_id = ${put(userId)} AND m.article_id = a.id ${aiJoin(put(userId))}
      WHERE a.id = ${put(id)} AND (s.deleted = 0 OR m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) LIMIT 1`
    const [row, made, translation] = await Promise.all([
      first<
        RawRow & {
          content: string
          fullContent: string | null
          isOutdated: number
          isWhole: number
          withoutMore: number
          tags: string
          siteUrl: string | null
          noteText: string | null
          bookmarkedAt: number | null
          original: number | null
          feedUrl: string
          options: string | null
          textAt: number
        }
      >(db, withOthers(userId, put, found), params),
      changeOf(db, userId, id),
      translationFor(context, id),
    ])
    if (!row) throw new UserError('This article is no longer available.', 404)
    const {
      fullContent,
      isOutdated,
      isWhole,
      withoutMore,
      content,
      tags,
      siteUrl,
      feedUrl,
      options,
      noteText,
      bookmarkedAt,
      textAt,
      ...rest
    } = row
    const text = textOf({
      content,
      full: fullContent,
      isOutdated: isOutdated === 1,
      words: rest.words,
    })
    // Plugins and scripts get this too, and may put it into a page.
    const clean = (html: string) =>
      toHtml(parseContent(html, rest.url, (url) => mayShow(url, feedUrl, host)))
    const isFull = fullContent !== null && isOutdated !== 1
    const texts = { content: clean(text), teaser: text === content ? undefined : clean(content) }
    const change = made && {
      ...made.change,
      lacksRest: made.isStart && restOf({ ...texts, url: rest.url }) !== '',
      // When only another device has the newer text, there is nothing better to write it from.
      isOutdated:
        made.change.content !== null &&
        made.change.createdAt < Math.min(rest.editedAt ?? 0, textAt),
    }
    const isDone = change?.content && !change.lacksRest && !change.isOutdated
    return {
      ...toRow(rest),
      ...texts,
      full: isFull,
      stale: isFull && isOutdated === 2,
      textAt,
      more:
        isFull || isWhole === 1 || !rest.url
          ? 'no'
          : withoutMore >= enoughWithoutMore
            ? 'unlikely'
            : 'likely',
      tags: JSON.parse(tags),
      siteUrl,
      noteText: noteText ?? '',
      bookmarkedAt,
      mail: isMail(id) ? allowedBy(options) : undefined,
      change,
      original: rest.original === null ? undefined : rest.original === 1,
      translateInto: isDone ? undefined : translation?.language,
    }
  },
})

/** What AI made of an article, and whether that may cover only what its feed sent. */
async function changeOf(
  db: Db,
  userId: string,
  id: string,
): Promise<{ change: Omit<AiChange, 'lacksRest' | 'isOutdated'>; isStart: boolean } | undefined> {
  type Row = Omit<AiChange, 'hidden' | 'style' | 'isTranslation' | 'lacksRest' | 'isOutdated'> & {
    hidden: number
    isStart: number
  }
  const row = await first<Row>(
    db,
    `SELECT t.title, t.excerpt, t.content, a.title AS originalTitle, a.excerpt AS originalExcerpt, t.reason, t.model, t.prompt,
      t.content_model AS contentModel, t.content_prompt AS contentPrompt, t.hidden, t.content_is_start AS isStart, t.created_at AS createdAt
      FROM ai_texts t JOIN articles a ON a.id = t.article_id WHERE t.user_id = ? AND t.article_id = ?`,
    [userId, id],
  )
  if (!row || (row.title === null && row.excerpt === null && row.content === null)) return undefined
  const { isStart, ...rest } = row
  const style = styleOf(row.contentPrompt)
  const isTranslation = style === 'translate'
  const change = { ...rest, hidden: row.hidden === 1, style, isTranslation }
  return { change, isStart: isStart === 1 && isTranslation }
}

/** Returns the note, and since when it is a bookmark. */
export async function assertKnown({ db, userId }: Pick<Context, 'db' | 'userId'>, id = '') {
  const known = await first<{ bookmarkedAt: number | null; note: string | null }>(
    db,
    `SELECT m.bookmarked_at AS bookmarkedAt, m.note FROM articles a
      LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.id = ? AND ${isReachable}`,
    [userId, id, userId, userId],
  )
  if (!known) throw new UserError('This article is no longer available.', 404)
  return known
}

const mark = command({
  summary:
    'Mark articles as read or unread, or add and remove bookmarks. Removing a single one returns since when it was there, so that it can be undone.',
  effect: 'write',
  input: z
    .object({
      ids: z.array(z.string()).min(1).max(500),
      read: z.boolean().optional(),
      bookmarked: z.boolean().optional(),
      bookmarkedAt: z
        .number()
        .int()
        .optional()
        .describe('Since when, in milliseconds, for a bookmark that comes back to its old place'),
    })
    .refine(
      ({ read, bookmarked }) => read !== undefined || bookmarked !== undefined,
      'Set read or bookmarked.',
    ),
  async run({ db, userId, now, emit }, { ids, read, bookmarked, bookmarkedAt }) {
    const time = now()
    const isRead = read !== undefined
    const isKept = bookmarked !== undefined
    if (!isRead && !isKept) return
    const sets: string[] = []
    if (isRead)
      sets.push(
        'read = excluded.read',
        'updated_at = excluded.updated_at',
        `text_at = ${sameTextAt}`,
      )
    if (isKept)
      sets.push(
        'bookmarked_at = excluded.bookmarked_at',
        'bookmark_changed_at = excluded.bookmark_changed_at',
        ...(bookmarked
          ? ['saved_at = excluded.saved_at', 'muted = 0']
          : ['saved_at = CASE WHEN note IS NULL THEN NULL ELSE saved_at END']),
      )
    const saved = bookmarked ? time : null
    const before = ids.length === 1 ? await assertKnown({ db, userId }, ids[0]) : undefined
    await db.batch(
      ids.map((id) => ({
        sql: `INSERT INTO marks (user_id, article_id, read, bookmarked_at, saved_at, updated_at, bookmark_changed_at)
          SELECT ?, id, ?, ?, ?, ?, ? FROM articles a WHERE a.id = ? AND ${isReachable}
          ON CONFLICT (user_id, article_id) DO UPDATE SET ${sets.join(', ')}`,
        params: [
          userId,
          Number(read ?? false),
          saved && Math.min(bookmarkedAt ?? time, time),
          saved,
          isRead ? time : 0,
          isKept ? time : 0,
          id,
          userId,
          userId,
        ],
      })),
    )
    const marks = { ids, ...(isRead && { read }), ...(isKept && { bookmarked }) }
    emit({ type: 'changed', topics: ['articles'], userId, marks })
    if (bookmarked === false && before) return { bookmarkedAt: before.bookmarkedAt ?? undefined }
  },
})

/**
 * The unread articles of a list, without those that arrived after someone loaded it. What seems to come from the future
 * was fetched while the clock was ahead.
 */
const unreadOf = (list: Scope, before: number, now: number, userId: string, put: Put) =>
  `FROM articles a ${joins(list, userId, put)} WHERE ${where(list, userId, put)}
    AND ifnull(m.read, 0) = 0 AND (a.fetched_at <= ${put(before)} OR a.fetched_at > ${put(now)})`

/**
 * What was marked as read in one go. An article that someone marked or opened since then stays read, because it got a
 * later time, or was opened for the first time after it.
 */
const markedAt = (time: number, { isForOthers }: Scope, userId: string, put: Put) =>
  `FROM marks m JOIN articles a ON a.id = m.article_id WHERE m.user_id = ${put(userId)} AND m.read = 1
    AND m.updated_at = ${put(time)} AND ifnull(m.opened_at, 0) <= ${put(time)}
    ${isForOthers ? `AND ${mayLeave('a', put(userId))}` : ''}`

const before = z.number().int().optional().describe('Only articles fetched up to this time')

const countUnread = command({
  summary:
    'Count the unread articles of a list, and how many of them were published in the last days. It tells what would stay after marking older ones as read.',
  effect: 'read',
  input: scope.extend({
    before,
    days: z.array(z.number().int().min(1).max(365)).max(8).default([1, 3, 7]),
  }),
  check: assertThere,
  async run({ db, userId, now, isForOthers }, { before, days, ...scope }) {
    const list = { ...scope, isForOthers }
    const time = now()
    const { params, put } = parameters()
    const recent = days.map(
      (count) => `count(*) FILTER (WHERE a.published_at > ${put(time - count * 86_400_000)})`,
    )
    const [row] = await db.all<{ total: number; recent: string }>(
      `SELECT json_array(${recent}) AS recent, count(*) AS total ${unreadOf(list, before ?? time, time, userId, put)}`,
      params,
    )
    const counts = JSON.parse(row?.recent ?? '[]') as number[]
    return {
      total: row?.total ?? 0,
      recent: days.map((count, index) => ({ days: count, unread: counts[index] ?? 0 })),
    }
  },
})

const markAllRead = command({
  summary:
    'Mark every article in a list as read, or only the older ones. Returns the time as at. To undo all of it, send only this time as undo.',
  effect: 'write',
  input: scope
    .extend({
      before,
      olderThan: z
        .number()
        .int()
        .min(1)
        .max(365)
        .optional()
        .describe('Only articles published more than this many days ago'),
      undo: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('The at of an earlier call. What it marked as read becomes unread again'),
    })
    .refine(
      ({ undo, feedId, folderId, query, before, olderThan }) =>
        !undo || !(feedId || folderId || query || before || olderThan),
      'Send undo alone. It is about all that was marked then.',
    ),
  async run({ db, userId, now, emit, isForOthers }, { before, olderThan, undo, ...scope }) {
    const list = { ...scope, isForOthers }
    const time = now()
    const { params, put } = parameters()
    let sql = undo
      ? `SELECT a.id ${markedAt(undo, list, userId, put)}`
      : `SELECT a.id ${unreadOf(list, before ?? time, time, userId, put)}`
    if (olderThan) sql += ` AND a.published_at <= ${put(time - olderThan * 86_400_000)}`
    const rows = await db.all<{ id: string }>(sql, params)
    const ids = rows.map(({ id }) => id)
    // Other programs may cut a long answer, and the ids of thousands are one. So the time comes first.
    const done = { at: time, ids }
    if (ids.length === 0) return done
    const read = !undo
    await db.run(
      `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT ?, value, ?, ? FROM json_each(?) WHERE true
        ON CONFLICT (user_id, article_id) DO UPDATE SET read = excluded.read, updated_at = excluded.updated_at, text_at = ${sameTextAt}`,
      [userId, Number(read), time, JSON.stringify(ids)],
    )
    emit({ type: 'changed', topics: ['articles'], userId, marks: { ids, read } })
    return done
  },
})

export const articleCommands = {
  'articles.list': list,
  'articles.top': top,
  'articles.get': get,
  'articles.mark': mark,
  'articles.countUnread': countUnread,
  'articles.markAllRead': markAllRead,
}
