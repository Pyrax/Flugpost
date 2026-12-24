import { breathe } from './breathe.ts'
import { teaserWords } from './content/whole.ts'
import type { System } from './context.ts'
import { chunk, type Db, marks, runAll, type Statement } from './db.ts'
import { articleId, type ParsedArticle, type ParsedFeed } from './feed/parse.ts'
import { mayShow } from './http.ts'
import { realId } from './id.ts'
import { longestKeep } from './prune.ts'
import { type Rule, ruleStatements, rulesFor } from './rulings.ts'
import { indexStatement } from './search.ts'
import { readTerms, Stories, type StoryItem, termsOf, writeTerms } from './stories.ts'

const day = 86_400_000
const maxContent = 400_000

/** What the visits of many feeds share, so that it is read from the database only once. */
export interface Round {
  stories?: Stories
  keepDays?: Promise<number>
}

interface Target {
  id: string
  url: string
  fetched_at: number | null
}

type Incoming = ParsedArticle & { id: string; publishedAt: number }

/** What a visit brought, next to what is here already. */
interface Found {
  fresh: Incoming[]
  edited: Incoming[]
  rules: Rule[]
  lang?: string
}

/** Reads all that is needed to store the articles. Several feeds can do that at the same time. */
export async function compareArticles(
  system: System,
  feed: Target,
  parsed: ParsedFeed,
  round: Round,
): Promise<Found> {
  const { db } = system
  const now = system.now()
  const incoming = parsed.articles.map(
    (article, index): Incoming => ({
      ...article,
      imageUrl:
        article.imageUrl && mayShow(article.imageUrl, feed.url, system.host)
          ? article.imageUrl
          : undefined,
      id: articleId(feed.url, article.guid),
      publishedAt: article.publishedAt ?? now - index * 1000,
    }),
  )
  await keepOldIds(db, feed, incoming)
  const [changes, rules] = await Promise.all([
    compare(db, feed, incoming, now, round),
    rulesFor(db, feed.id),
  ])
  return { ...changes, rules, lang: parsed.lang }
}

/**
 * Stores what is new or was edited, and does the rest of the visit in the same go. Returns when the next feed may
 * begin, with a promise of how many articles are new once they are stored.
 * Feeds do this one after the other. Otherwise two that bring the same story at once would not see each other, and each
 * could use up the daily maximum of an alert.
 */
export async function storeArticles(
  system: System,
  feed: Target,
  { fresh, edited, rules, lang }: Found,
  round: Round,
  rest: Statement[],
): Promise<{ stored: Promise<number> }> {
  const { db, host } = system
  const now = system.now()
  const items = await toItems(db, feed, fresh, now, round)
  const news = fresh.map((article, index) => ({ ...article, item: items[index] as StoryItem }))
  const statements = [
    ...news.flatMap((article) => insertion(article, feed.id, lang, now)),
    ...edited.flatMap((article) => correction(article, feed.id)),
    ...(await ruleStatements(
      db,
      feed,
      rules,
      news.map(({ item, ...article }) => ({ ...article, storyId: item.storyId })),
      now,
    )),
    ...rest,
  ]
  const store = async () => {
    await runAll(db, statements)
    // On a device, nobody else can have brought one.
    if (fresh.length > 0 && host.kind === 'server') await adoptCopies(db, feed)
    return fresh.length
  }
  const stored = store()
  // Alerts are counted in the database. The stories are in the round already, and writing takes a phone long.
  if (rules.some(({ kind }) => kind === 'alert')) await stored
  return { stored }
}

/** Papers that arXiv had revised before they first came here were once stored under the number of that revision. */
async function keepOldIds(db: Db, feed: Target, incoming: Incoming[]): Promise<void> {
  if (!incoming.some(({ guid }) => guid.includes('//arxiv.org/abs/'))) return
  const revised = await db.all<{ id: string; guid: string }>(
    "SELECT id, guid FROM articles WHERE feed_id = ? AND guid NOT LIKE '%v1'",
    [feed.id],
  )
  const ids = new Map(revised.map(({ id, guid }) => [guid.replace(/v\d+$/, 'v1'), id]))
  for (const article of incoming) article.id = ids.get(article.guid) ?? article.id
}

/** Tells apart what is new, what was edited and what needs no work. */
async function compare(db: Db, feed: Target, incoming: Incoming[], now: number, round: Round) {
  type Known = { id: string; title: string; content: string; feedId: string; isGone: number }
  const lists = await Promise.all(
    chunk(incoming.map(({ id }) => id)).map((ids) =>
      db.all<Known>(
        `SELECT id, title, content, feed_id AS feedId, 0 AS isGone FROM articles WHERE id IN (${marks(ids.length)})
          UNION ALL SELECT id, '', '', '', 1 FROM gone WHERE id IN (${marks(ids.length)})`,
        [...ids, ...ids],
      ),
    ),
  )
  const rows = lists.flat()
  const known = new Map(rows.filter(({ isGone }) => !isGone).map((row) => [row.id, row]))
  const gone = new Set(rows.filter(({ isGone }) => isGone).map(({ id }) => id))
  if (feed.fetched_at) round.keepDays ??= longestKeep(db)
  const cutoff = round.keepDays && feed.fetched_at ? now - (await round.keepDays) * day : 0
  return {
    fresh: incoming.filter(
      ({ id, publishedAt }) => !known.has(id) && !gone.has(id) && publishedAt >= cutoff,
    ),
    edited: incoming.filter((article) => {
      const old = known.get(article.id)
      return (
        old &&
        (old.title !== article.title ||
          old.content !== article.content.slice(0, maxContent) ||
          old.feedId !== feed.id)
      )
    }),
  }
}

/** Finds out which new articles tell a story that another feed has too. */
async function toItems(
  db: Db,
  feed: Target,
  fresh: Incoming[],
  now: number,
  round: Round,
): Promise<StoryItem[]> {
  const items: StoryItem[] = []
  for (const { id, title, excerpt, publishedAt } of fresh) {
    items.push({ id, feedId: feed.id, storyId: id, terms: termsOf(title, excerpt), publishedAt })
    await breathe()
  }
  const recent = items.filter(({ publishedAt }) => publishedAt > now - 3 * day)
  if (recent.length > 0) {
    round.stories ??= await Stories.of(await recentItems(db, now))
    await round.stories.assign(recent)
  }
  return items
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

function insertion(
  article: Incoming & { item: StoryItem },
  feedId: string,
  lang: string | undefined,
  now: number,
): Statement[] {
  return [
    {
      sql: `INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, excerpt, content, author, image_url, lang, tags,
        words, published_at, fetched_at, story_id, terms, image_small) VALUES (${marks(17)})`,
      params: [
        article.id,
        feedId,
        article.guid,
        article.url ?? null,
        article.title,
        article.excerpt,
        article.content.slice(0, maxContent),
        article.author ?? null,
        article.imageUrl ?? null,
        lang ?? null,
        JSON.stringify(article.tags),
        article.words,
        article.publishedAt,
        now,
        article.item.storyId,
        writeTerms(article.item.terms),
        Number(article.isImageSmall ?? false),
      ],
    },
    indexStatement(article.id, article.title, article.excerpt, article.text),
  ]
}

function correction(article: Incoming, feedId: string): Statement[] {
  return [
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
          feedId,
          value ?? null,
          value ?? null,
        ]),
        feedId,
        article.words,
        feedId,
        article.publishedAt,
        feedId,
        article.id,
      ],
    },
    {
      sql: 'DELETE FROM articles_fts WHERE rowid = (SELECT rowid FROM articles WHERE id = ?)',
      params: [article.id],
    },
    indexStatement(article.id, article.title, article.excerpt, article.text),
  ]
}

/**
 * People may have bookmarked an article before its feed came to this server, see sync.ts. Now their copies give way to
 * the article itself.
 */
async function adoptCopies(db: Db, feed: Target): Promise<void> {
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
