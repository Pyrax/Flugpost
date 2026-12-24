import { htmlToText } from './content/text.ts'
import { teaserWords } from './content/whole.ts'
import type { Context, System } from './context.ts'
import { chunk, type Db, first, marks, type Statement } from './db.ts'
import { isPage, readFeed } from './feed/page.ts'
import { articleId, type ParsedFeed, shortTitle } from './feed/parse.ts'
import { findIcon } from './feed/previews.ts'
import { sourceOf } from './feed/sources.ts'
import { type HttpResponse, mayOpen, mayShow } from './http.ts'
import { realId } from './id.ts'
import { noticeStatement } from './notices.ts'
import { matches, readSpec } from './rules.ts'
import { indexStatement } from './search.ts'
import { readSettings } from './settings.ts'
import { sentDays, traceDays } from './snapshot.ts'
import { assignStories, readTerms, type StoryItem, termsOf, writeTerms } from './stories.ts'

export interface FeedRow {
  id: string
  url: string
  fetch_url: string
  site_url: string | null
  title: string
  icon_url: string | null
  etag: string | null
  last_modified: string | null
  fetched_at: number | null
  last_article_at: number | null
  failures: number
}

const minute = 60_000
const day = 86_400_000
const maxContent = 400_000

/** Visits every feed that is due. */
export async function refreshDue(
  system: System,
  limit = 40,
  onVisit?: (done: number, total: number) => void,
): Promise<number> {
  // No pause is longer than a day. A later time is from a clock that was ahead for a while.
  const due = await system.db.all<FeedRow>(
    `SELECT f.* FROM feeds f WHERE (next_fetch_at <= ? OR next_fetch_at > ?) AND EXISTS
      (SELECT 1 FROM subscriptions s WHERE s.feed_id = f.id AND s.deleted = 0) ORDER BY next_fetch_at LIMIT ?`,
    [system.now(), system.now() + day, limit],
  )
  let added = 0
  let done = 0
  const queue = [...due]
  const worker = async () => {
    for (let feed = queue.shift(); feed; feed = queue.shift()) {
      // Six work side by side, so the sum is read only after the visit.
      const found = await refreshFeed(system, feed)
      added += found
      onVisit?.(++done, due.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(6, due.length) }, worker))
  return added
}

/** Visits one feed and stores what is new. Never throws: a failure is saved with the feed and shown to the reader. */
export async function refreshFeed(system: System, feed: FeedRow): Promise<number> {
  const { db, http, now } = system
  try {
    const headers: Record<string, string> = {}
    if (feed.etag) headers['If-None-Match'] = feed.etag
    if (feed.last_modified) headers['If-Modified-Since'] = feed.last_modified
    const response = await http(feed.fetch_url, { headers })
    if (response.status === 304) {
      await saveVisit(db, feed, response, undefined, now())
      return 0
    }
    if (!response.ok) throw new Error(sourceOf(feed.url)?.gone ?? statusText(response.status))
    const parsed = readFeed(response.text, isPage(feed.url) ? feed.url : feed.fetch_url, now())
    const added = await storeArticles(system, feed, parsed)
    // Pages often have no dates, so only the top of the list counts as new there.
    if (!feed.fetched_at) {
      await markOldRead(system, feed.id, undefined, isPage(feed.url) ? 0 : 7)
      await forgetOldNames(db, feed.id, parsed.title)
    }
    const icon =
      feed.icon_url ??
      parsed.iconUrl ??
      (parsed.siteUrl && mayOpen(parsed.siteUrl, feed.url)
        ? await findIcon(http, parsed.siteUrl)
        : undefined) ??
      parsed.logoUrl
    await saveVisit(db, feed, response, parsed, now(), icon)
    // Rules may have raised an alert for one of them.
    if (added > 0) system.emit({ type: 'changed', topics: ['articles', 'feeds', 'notices'] })
    return added
  } catch (error) {
    const failures = feed.failures + 1
    const wait = Math.min(day, 15 * minute * 2 ** Math.min(failures, 7))
    // The visit does not count, so that the next one is still the first where none worked yet.
    await db.run('UPDATE feeds SET failures = ?, error = ?, next_fetch_at = ? WHERE id = ?', [
      failures,
      explain(error),
      now() + wait,
      feed.id,
    ])
    system.emit({ type: 'changed', topics: ['feeds'] })
    return 0
  }
}

/** Another reader exports the title of a feed also when nobody gave it a name. */
async function forgetOldNames(db: Db, id: string, title: string): Promise<void> {
  const named = await db.all<{ user_id: string; title: string }>(
    'SELECT user_id, title FROM subscriptions WHERE feed_id = ? AND title IS NOT NULL',
    [id],
  )
  for (const { user_id, title: name } of named)
    if (shortTitle(name) === title)
      await db.run(
        `UPDATE subscriptions SET title = NULL, title_changed_at = title_changed_at + 1 WHERE feed_id = ? AND user_id = ?`,
        [id, user_id],
      )
}

/**
 * A new feed should not start with hundreds of unread articles: only the last week, and at least five, stay unread. One
 * that came from another device was new when it was added there. The person did not read any of them, so such a mark has
 * no time and never counts on another device.
 */
export async function markOldRead(
  { db, now }: System,
  id: string,
  userId?: string,
  days = 7,
): Promise<void> {
  await db.run(
    `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT s.user_id, a.id, 1, 0 FROM
      (SELECT id, published_at, row_number() OVER (ORDER BY published_at DESC) AS place FROM articles WHERE feed_id = ?) a
      JOIN subscriptions s ON s.feed_id = ? AND s.deleted = 0 ${userId ? 'AND s.user_id = ?' : ''}
      WHERE a.place > 5 AND a.published_at < min(?, max(s.added_at, ?) - ?) ON CONFLICT DO NOTHING`,
    [
      id,
      id,
      ...(userId ? [userId] : []),
      now(),
      // Pages have no dates of their own, so there the time of this visit counts.
      days === 0 ? now() : now() - (sentDays - days) * day,
      days * day,
    ],
  )
}

async function saveVisit(
  db: Db,
  feed: FeedRow,
  response: HttpResponse,
  parsed: ParsedFeed | undefined,
  now: number,
  icon?: string,
) {
  const latest = Math.max(
    feed.last_article_at ?? 0,
    ...(parsed?.articles.map((article) => article.publishedAt ?? 0) ?? []),
  )
  await db.run(
    `UPDATE feeds SET failures = 0, error = NULL, fetched_at = ?, next_fetch_at = ?, etag = ?, last_modified = ?,
      last_article_at = ?, fetch_url = ?, title = ?, site_url = ?, description = coalesce(?, description),
      icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang) WHERE id = ?`,
    [
      now,
      now + pause(latest, now, await shortestPause(db, feed.id), parsed?.ttl),
      response.headers.get('etag') ?? feed.etag,
      response.headers.get('last-modified') ?? feed.last_modified,
      latest || null,
      response.movedTo ?? feed.fetch_url,
      parsed?.title ?? feed.title,
      parsed?.siteUrl ?? feed.site_url,
      parsed?.description ?? null,
      icon ?? null,
      parsed?.lang ?? null,
      feed.id,
    ],
  )
}

/** Quiet feeds are visited less often, which saves traffic on both sides. */
function pause(latest: number, now: number, wish: number, ttl = 0): number {
  const age = now - latest
  const base = age > 30 * day ? 12 * 60 : age > 7 * day ? 180 : 15
  return Math.max(base, wish, Math.min(ttl, 1440)) * minute
}

/** The reader who wants this feed most often decides. */
async function shortestPause(db: Db, id: string): Promise<number> {
  const rows = await db.all<{ value: string | null }>(
    `SELECT DISTINCT x.value FROM subscriptions s LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'refreshMinutes'
      WHERE s.feed_id = ? AND s.deleted = 0`,
    [id],
  )
  return Math.min(...rows.map(({ value }) => (value === null ? 30 : Number(value) || 30)), 1440)
}

const turns = new WeakMap<Db, Promise<unknown>>()

/**
 * Feeds are loaded side by side but stored one after the other. Otherwise two that bring the same story at once would
 * not see each other, and each could use up the daily maximum of an alert.
 */
function storeArticles(system: System, feed: FeedRow, parsed: ParsedFeed): Promise<number> {
  const before = turns.get(system.db) ?? Promise.resolve()
  const mine = before.catch(() => {}).then(() => storeNow(system, feed, parsed))
  turns.set(system.db, mine)
  return mine
}

async function storeNow(system: System, feed: FeedRow, parsed: ParsedFeed): Promise<number> {
  const { db } = system
  const now = system.now()
  const incoming = parsed.articles.map((article, index) => ({
    ...article,
    imageUrl:
      article.imageUrl && mayShow(article.imageUrl, feed.url, system.host)
        ? article.imageUrl
        : undefined,
    id: articleId(feed.url, article.guid),
    publishedAt: article.publishedAt ?? now - index * 1000,
  }))
  const known = new Map<string, { title: string; content: string; feedId: string }>()
  const gone = new Set<string>()
  for (const ids of chunk(incoming.map((article) => article.id))) {
    const rows = await db.all<{ id: string; title: string; content: string; feedId: string }>(
      `SELECT id, title, content, feed_id AS feedId FROM articles WHERE id IN (${marks(ids.length)})`,
      ids,
    )
    for (const row of rows) known.set(row.id, row)
    const removed = await db.all<{ id: string }>(
      `SELECT id FROM gone WHERE id IN (${marks(ids.length)})`,
      ids,
    )
    for (const { id } of removed) gone.add(id)
  }

  const cutoff = feed.fetched_at ? now - (await longestKeep(db)) * day : 0
  const fresh = incoming.filter(
    ({ id, publishedAt }) => !known.has(id) && !gone.has(id) && publishedAt >= cutoff,
  )
  const edited = incoming.filter((article) => {
    const old = known.get(article.id)
    return (
      old &&
      (old.title !== article.title ||
        old.content !== article.content.slice(0, maxContent) ||
        old.feedId !== feed.id)
    )
  })

  const items: StoryItem[] = fresh.map((article) => ({
    id: article.id,
    feedId: feed.id,
    storyId: article.id,
    terms: termsOf(article.title, article.excerpt),
    publishedAt: article.publishedAt,
  }))
  if (items.some((item) => item.publishedAt > now - 3 * day))
    assignStories(items, await recentItems(db, now))

  const statements: Statement[] = []
  for (const [index, article] of fresh.entries()) {
    const item = items[index] as StoryItem
    statements.push(
      {
        sql: `INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, excerpt, content, author, image_url, lang, tags,
          words, published_at, fetched_at, story_id, terms, image_small) VALUES (${marks(17)})`,
        params: [
          article.id,
          feed.id,
          article.guid,
          article.url ?? null,
          article.title,
          article.excerpt,
          article.content.slice(0, maxContent),
          article.author ?? null,
          article.imageUrl ?? null,
          parsed.lang ?? null,
          JSON.stringify(article.tags),
          article.words,
          article.publishedAt,
          now,
          item.storyId,
          writeTerms(item.terms),
          Number(article.isImageSmall ?? false),
        ],
      },
      indexStatement(article.id, article.title, article.excerpt, article.text),
    )
  }
  for (const article of edited) {
    statements.push(
      {
        // It may have been one person's bookmark until now, see sync.ts. Then nothing they wrote into it may stay.
        sql: `UPDATE articles SET url = ?, title = ?, excerpt = ?, content = ?, words = ?, tags = ?,
          author = CASE WHEN feed_id = ? THEN coalesce(?, author) ELSE ? END,
          image_url = CASE WHEN feed_id = ? THEN coalesce(?, image_url) ELSE ? END,
          full_content = CASE WHEN feed_id = ? THEN
            coalesce(full_content, CASE WHEN words >= ${teaserWords} AND ? < ${teaserWords} THEN content END) END,
          full_outdated = 1, is_whole = 0,
          published_at = CASE WHEN feed_id = ? THEN published_at ELSE ? END, feed_id = ? WHERE id = ?`,
        params: [
          article.url ?? null,
          article.title,
          article.excerpt,
          article.content.slice(0, maxContent),
          article.words,
          JSON.stringify(article.tags),
          ...[article.author, article.imageUrl].flatMap((value) => [
            feed.id,
            value ?? null,
            value ?? null,
          ]),
          feed.id,
          article.words,
          feed.id,
          article.publishedAt,
          feed.id,
          article.id,
        ],
      },
      {
        sql: 'DELETE FROM articles_fts WHERE rowid = (SELECT rowid FROM articles WHERE id = ?)',
        params: [article.id],
      },
      indexStatement(article.id, article.title, article.excerpt, article.text),
    )
  }
  const stories = new Map(items.map(({ id, storyId }) => [id, storyId]))
  const news = fresh.map((article) => ({
    ...article,
    storyId: stories.get(article.id) ?? article.id,
  }))
  statements.push(...(await ruleStatements(db, feed, news, now)))
  for (const part of chunk(statements, 60)) await db.batch(part)
  if (fresh.length > 0) await adoptCopies(db, feed)
  return fresh.length
}

/**
 * People may have bookmarked an article before its feed came to this server, see sync.ts. Now their copies give way to
 * the article itself.
 */
async function adoptCopies(db: Db, feed: Pick<FeedRow, 'id' | 'url'>): Promise<void> {
  const copies = await db.all<{ id: string; isLonger: number }>(
    `SELECT a.id, a.words >= ${teaserWords} AND b.words < ${teaserWords} AND b.full_content IS NULL AS isLonger
      FROM feeds f JOIN articles a ON a.feed_id = f.id JOIN articles b ON b.id = substr(a.id, 1, instr(a.id, '~') - 1)
      WHERE f.url > ? AND f.url < ? AND b.feed_id = ?`,
    // Every address of the form "feed#only-person".
    [`${feed.url}#only-`, `${feed.url}#only.`, feed.id],
  )
  if (copies.length === 0) return
  const [people] = await db.all<{ count: number }>('SELECT count(*) AS count FROM users')
  const isAlone = (people?.count ?? 0) < 2
  for (const { id, isLonger } of copies) {
    // The website may no longer have the whole text. But what one person brought is not for the others to read.
    if (isLonger && !isAlone) continue
    const article = realId(id)
    const ofCopy = (column: string) =>
      `(SELECT c.${column} FROM marks c WHERE c.user_id = marks.user_id AND c.article_id = ?)`
    await db.batch([
      ...(isLonger
        ? [
            {
              sql: 'UPDATE articles SET full_content = (SELECT content FROM articles WHERE id = ?), full_outdated = 1 WHERE id = ?',
              params: [id, article],
            },
          ]
        : []),
      // A filter may have made a mark for the article already. It must not cost a bookmark or a note.
      {
        sql: `UPDATE marks SET bookmarked_at = coalesce(bookmarked_at, ${ofCopy('bookmarked_at')}), note = coalesce(note, ${ofCopy('note')}),
          saved_at = coalesce(saved_at, ${ofCopy('saved_at')}), opened_at = coalesce(opened_at, ${ofCopy('opened_at')}),
          read = max(read, ${ofCopy('read')}), seconds = max(seconds, ${ofCopy('seconds')}), updated_at = max(updated_at, ${ofCopy('updated_at')}),
          bookmark_changed_at = max(bookmark_changed_at, ${ofCopy('bookmark_changed_at')}),
          note_changed_at = max(note_changed_at, ${ofCopy('note_changed_at')}), muted = 0
          WHERE article_id = ? AND EXISTS ${ofCopy('user_id')}`,
        params: [id, id, id, id, id, id, id, id, id, article, id],
      },
      ...[
        ['marks', 'article_id'],
        ['ai_texts', 'article_id'],
        ['deliveries', 'item_id'],
      ].map(([table, column]) => ({
        sql: `UPDATE OR IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`,
        params: [article, id],
      })),
      { sql: 'DELETE FROM marks WHERE article_id = ?', params: [id] },
      { sql: 'DELETE FROM articles WHERE id = ?', params: [id] },
    ])
  }
}

async function recentItems(db: Db, now: number): Promise<StoryItem[]> {
  const rows = await db.all<{
    id: string
    feed_id: string
    story_id: string
    terms: string
    published_at: number
  }>(
    'SELECT id, feed_id, story_id, terms, published_at FROM articles WHERE published_at > ? ORDER BY published_at DESC LIMIT 2000',
    [now - 3 * day],
  )
  return rows.map((row) => ({
    id: row.id,
    feedId: row.feed_id,
    storyId: row.story_id,
    terms: readTerms(row.terms),
    publishedAt: row.published_at,
  }))
}

type Fresh = {
  id: string
  title: string
  text: string
  author?: string
  tags: string[]
  excerpt: string
  storyId: string
}

/** Stories a rule has reported already. */
async function toldStories(
  db: Db,
  rule: { user_id: string; id: string },
  hits: Fresh[],
): Promise<Set<string>> {
  const told = new Set<string>()
  for (const part of chunk(hits.map(({ storyId }) => storyId))) {
    const rows = await db.all<{ storyId: string }>(
      `SELECT DISTINCT a.story_id AS storyId FROM articles a JOIN notices n ON n.article_id = a.id
        WHERE a.story_id IN (${marks(part.length)}) AND n.user_id = ? AND n.rule_id = ? AND n.status <> 'rejected'`,
      [...part, rule.user_id, rule.id],
    )
    for (const { storyId } of rows) told.add(storyId)
  }
  return told
}

/** Hides muted articles, bookmarks wanted ones and raises alerts for each reader of the feed. */
async function ruleStatements(
  db: Db,
  feed: Pick<FeedRow, 'id' | 'fetched_at'>,
  fresh: (Fresh & { before?: Fresh })[],
  now: number,
  onlyFor?: string,
): Promise<Statement[]> {
  if (fresh.length === 0) return []
  const rows = await db.all<{
    user_id: string
    id: string
    kind: string
    name: string
    spec: string
    folder_id: string | null
    outlet: string
  }>(
    `SELECT r.user_id, r.id, r.kind, r.name, r.spec, s.folder_id, coalesce(s.title, f.title) AS outlet FROM rules r
      JOIN subscriptions s ON s.user_id = r.user_id AND s.feed_id = ? AND s.deleted = 0 JOIN feeds f ON f.id = s.feed_id
      WHERE r.enabled = 1 AND r.deleted = 0 ${onlyFor ? 'AND r.user_id = ?' : ''}`,
    onlyFor ? [feed.id, onlyFor] : [feed.id],
  )
  const statements: Statement[] = []
  for (const row of rows) {
    // A damaged rule of one person must not stop the feed for everyone.
    const spec = readSpec(row.spec)
    if (!spec) continue
    const isHit = (article: Fresh) =>
      matches(spec, { ...article, feedId: feed.id, folderId: row.folder_id })
    const hits = fresh.filter(
      (article) => isHit(article) && !(article.before && isHit(article.before)),
    )
    if (hits.length === 0) continue
    if (row.kind === 'mute') {
      for (const hit of hits) {
        statements.push({
          sql: `INSERT INTO marks (user_id, article_id, muted, updated_at) VALUES (?, ?, 1, 0)
            ON CONFLICT (user_id, article_id) DO UPDATE SET muted = bookmarked_at IS NULL AND note IS NULL`,
          params: [row.user_id, hit.id],
        })
      }
      continue
    }
    if (row.kind === 'save') {
      if (!feed.fetched_at) continue
      for (const hit of hits) {
        // The oldest change of all, so that it never undoes what the person did with the article on another device.
        statements.push({
          sql: `INSERT INTO marks (user_id, article_id, bookmarked_at, saved_at, bookmark_changed_at, updated_at)
            SELECT ?, id, ?, ?, 1, 0 FROM articles WHERE id = ?
            ON CONFLICT (user_id, article_id) DO UPDATE SET bookmarked_at = excluded.bookmarked_at, muted = 0,
            saved_at = excluded.saved_at, bookmark_changed_at = excluded.bookmark_changed_at
            WHERE marks.bookmark_changed_at < excluded.bookmark_changed_at`,
          params: [row.user_id, now, now, hit.id],
        })
      }
      continue
    }
    if (!feed.fetched_at) continue // The first visit brings old articles. Those are not news.
    const sent = await first<{ count: number }>(
      db,
      "SELECT count(*) AS count FROM notices WHERE user_id = ? AND rule_id = ? AND status IN ('new', 'seen') AND created_at > ?",
      [row.user_id, row.id, now - day],
    )
    let left = spec.maxPerDay - (sent?.count ?? 0)
    // One story is one alert, however many outlets report on it.
    const told = await toldStories(db, row, hits)
    for (const hit of hits) {
      if (told.has(hit.storyId)) continue
      told.add(hit.storyId)
      const status = spec.question ? 'asking' : left-- > 0 ? 'new' : 'held'
      statements.push(
        noticeStatement({
          userId: row.user_id,
          kind: 'alert',
          title: hit.title,
          body: `${row.name} · ${row.outlet}`,
          articleId: hit.id,
          ruleId: row.id,
          status,
          now,
        }),
      )
    }
  }
  return statements
}

/**
 * Rules also count for what an AI wrote for one person, such as an English title for a Japanese article.
 * Whatever the original matched was already handled when the article arrived.
 */
export async function rewrittenStatements(
  { db, userId, now }: Pick<Context, 'db' | 'userId' | 'now'>,
  texts: { id: string; title: string | null; summary: string | null }[],
): Promise<Statement[]> {
  const rows = await db.all<{
    id: string
    feedId: string
    title: string
    excerpt: string
    content: string
    author: string | null
    tags: string
    storyId: string
    isNews: number
  }>(
    `SELECT a.id, a.story_id AS storyId, a.feed_id AS feedId, a.title, a.excerpt, substr(a.content, 1, 30000) AS content, a.author, a.tags,
      a.fetched_at > s.added_at + 60000 AS isNews FROM articles a
      JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0 WHERE a.id IN (${marks(texts.length)})`,
    [userId, ...texts.map(({ id }) => id)],
  )
  const written = new Map(texts.map((text) => [text.id, text]))
  const statements: Statement[] = []
  for (const { feedId, isNews, content, author, ...row } of rows) {
    const before: Fresh = {
      ...row,
      text: htmlToText(content),
      author: author ?? undefined,
      tags: JSON.parse(row.tags),
    }
    const { title, summary } = written.get(row.id) ?? {}
    const after = { ...before, title: title ?? row.title, text: summary ?? '', before }
    const feed = { id: feedId, fetched_at: isNews || null }
    statements.push(...(await ruleStatements(db, feed, [after], now(), userId)))
  }
  return statements
}

async function longestKeep(db: Db): Promise<number> {
  const users = await db.all<{ user_id: string }>(
    'SELECT DISTINCT user_id FROM subscriptions WHERE deleted = 0',
  )
  const days = await Promise.all(
    users.map(async ({ user_id }) => (await readSettings(db, user_id)).keepDays || 36_500),
  )
  return Math.max(90, ...days)
}

/**
 * Removes articles that everyone has read or left unread for a year, and feeds that nobody follows. Bookmarks, notes and
 * the newest articles of every feed stay.
 */
export async function prune(system: System): Promise<void> {
  const { db, now } = system
  const time = now()
  const keep = `(ifnull(x.value, 90) + 0)`
  const old = `SELECT a.n, a.id, a.published_at AS publishedAt, EXISTS
      (SELECT 1 FROM subscriptions s WHERE s.feed_id = a.feed_id AND s.deleted = 0) AS isFollowed FROM articles a
    WHERE a.n > ? AND NOT EXISTS
      (SELECT 1 FROM marks m WHERE m.article_id = a.id AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM subscriptions s
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'keepDays'
      WHERE s.feed_id = a.feed_id AND (s.deleted = 0 OR s.updated_at > ? - ${day}) AND (${keep} = 0 OR a.published_at >
        ? - ${day} * CASE WHEN ifnull(m.read, 0) = 1 OR ifnull(m.muted, 0) = 1 THEN ${keep} ELSE max(365, ${keep}) END
        OR a.published_at >= ifnull((SELECT b.published_at FROM articles b WHERE b.feed_id = a.feed_id
          ORDER BY b.published_at DESC LIMIT 1 OFFSET 9), 0)))
    ORDER BY a.n LIMIT 500`
  type Old = { n: number; id: string; publishedAt: number; isFollowed: number }
  for (let last: Old | undefined, isDone = false; !isDone; ) {
    const rows: Old[] = await db.all<Old>(old, [last?.n ?? 0, time, time])
    for (const part of chunk(rows, 30)) {
      const ids = part.map(({ id }) => id)
      const list = marks(ids.length)
      const followed = part.filter(({ isFollowed }) => isFollowed)
      await db.batch([
        ...followed.map(({ id, publishedAt }) => ({
          sql: 'INSERT OR IGNORE INTO gone (id, published_at) VALUES (?, ?)',
          params: [id, publishedAt],
        })),
        {
          sql: `DELETE FROM articles_fts WHERE rowid IN (SELECT rowid FROM articles WHERE id IN (${list}))`,
          params: ids,
        },
        { sql: `DELETE FROM articles WHERE id IN (${list})`, params: ids },
      ])
    }
    last = rows.at(-1)
    isDone = rows.length < 500
  }
  await db.run('DELETE FROM gone WHERE published_at < ?', [time - (await longestKeep(db)) * day])
  await db.batch([
    {
      sql: `DELETE FROM feeds WHERE NOT EXISTS (SELECT 1 FROM articles a WHERE a.feed_id = feeds.id)
        AND NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = feeds.id AND (s.deleted = 0 OR s.updated_at > ?))
        AND NOT EXISTS (SELECT 1 FROM group_feeds g WHERE g.feed_id = feeds.id)`,
      // Without a trace of the removal, a device that was away for long would bring the feed back.
      params: [now() - traceDays * day],
    },
    // Its articles are gone, so someone who follows it again needs all of it.
    {
      sql: `UPDATE feeds SET etag = NULL, last_modified = NULL
        WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.feed_id = feeds.id AND s.deleted = 0)`,
    },
    // Another device may have sent them before the feed brings the article here.
    {
      sql: `DELETE FROM ai_texts WHERE created_at < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = ai_texts.article_id)`,
      params: [now() - 14 * day],
    },
    {
      sql: "DELETE FROM summaries WHERE created_at < CASE WHEN kind = 'visit' THEN ? WHEN deleted = 1 THEN ? END",
      params: [now() - 30 * day, now() - traceDays * day],
    },
    { sql: 'DELETE FROM notices WHERE created_at < ?', params: [now() - 60 * day] },
    // Folders keep theirs, so that a file is never written over by another one.
    {
      sql: "DELETE FROM deliveries WHERE target NOT LIKE 'folder:%' AND ifnull(sent_at, retry_at) < ?",
      params: [now() - 60 * day],
    },
    {
      sql: `DELETE FROM marks WHERE bookmarked_at IS NULL AND note IS NULL AND updated_at < ?
        AND max(bookmark_changed_at, note_changed_at) < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = marks.article_id)`,
      params: [now() - 180 * day, now() - traceDays * day],
    },
  ])
}

const statusText = (status: number) =>
  status === 404 || status === 410
    ? 'This feed no longer exists at its address.'
    : status === 401 || status === 403
      ? 'The website refuses access to this feed.'
      : status === 429
        ? 'The website asked us to slow down.'
        : `The website answered with error ${status}.`

export function explain(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/Unrecognized feed format|DetectError|Malformed/i.test(message))
    return 'The address no longer returns a feed.'
  if (/abort|timeout|timed out/i.test(message)) return 'The website took too long to answer.'
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo|dns/i.test(message)) return 'The website could not be found.'
  if (/fetch failed|network|ECONN/i.test(message)) return 'The website could not be reached.'
  return message.slice(0, 200)
}
