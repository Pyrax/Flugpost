import { breathe } from './breathe.ts'
import { teaserWords } from './content/whole.ts'
import type { System } from './context.ts'
import { chunk, type Db, marks, runAll, type Statement } from './db.ts'
import { isPage } from './feed/page.ts'
import { articleId, type ParsedArticle, type ParsedFeed } from './feed/parse.ts'
import { mayShow } from './http.ts'
import { hashId, realId } from './id.ts'
import { isMail, isNoMail } from './mail/privacy.ts'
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
  listed: string | null
}

type Incoming = ParsedArticle & { id: string; publishedAt: number }

/** What a visit brought, next to what is here already. */
interface Found {
  fresh: Incoming[]
  edited: Incoming[]
  /** The ids of all articles without a date. */
  undated: string[]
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
      id: isMail(feed.id)
        ? `${feed.id}-${hashId(article.guid)}`
        : articleId(feed.url, article.guid),
      // Without a date, the order of the file is kept.
      publishedAt: article.publishedAt ?? now - index * 1000,
    }),
  )
  await keepOldIds(db, feed, incoming)
  const undated = incoming.filter((_, index) => !parsed.articles[index]?.publishedAt)
  const ids = undated.map(({ id }) => id)
  const [changes, rules] = await Promise.all([
    compare(db, feed, incoming, now, round),
    rulesFor(db, feed.id),
  ])
  return { ...changes, undated: ids, rules, lang: parsed.lang }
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
  const news = fresh.map((article, index) => ({ ...article, ...(items[index] as StoryItem) }))
  const statements = [
    ...news.flatMap((article) => insertion(article, lang, now)),
    ...edited.flatMap((article) => correction(article, feed.id)),
    ...(await ruleStatements(db, feed, rules, news, now)),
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

interface Known {
  id: string
  title: string
  excerpt: string
  content: string
  feedId: string
  /** Only of an article that came with a new id. */
  url?: string
}

/**
 * Websites give all articles new ids when they move, and some do so at every visit. Such an article keeps the id that it
 * has here. Returns what is known about these.
 */
async function recognize(db: Db, feed: Target, incoming: Incoming[], strange: Incoming[]) {
  // A page has at best the dates of some articles. But there the link was the id.
  const needsDate = !isPage(feed.url)
  const lists = await Promise.all(
    chunk(strange).map((part) =>
      db.all<Known & { publishedAt: number }>(
        `SELECT id, title, excerpt, content, feed_id AS feedId, url, published_at AS publishedAt FROM articles
          WHERE feed_id = ? AND url IS NOT NULL AND ${needsDate ? 'published_at' : 'title'} IN (${marks(part.length)})`,
        [feed.id, ...part.map(({ publishedAt, title }) => (needsDate ? publishedAt : title))],
      ),
    ),
  )
  const listed = new Set(incoming.map(({ id }) => id))
  const others = lists.flat().filter(({ id }) => !listed.has(id))
  // The place on the website stays the same, also when the website has another name.
  const keyOf = ({ url, title, publishedAt }: Pick<Incoming, 'url' | 'title' | 'publishedAt'>) =>
    url && `${needsDate && publishedAt} ${url.replace(/^\w+:\/\/[^/]*/, '')} ${title}`
  const known = new Map(others.map((article) => [keyOf(article), article]))
  return strange.flatMap((article) => {
    const old = article.url && known.get(keyOf(article))
    if (!old) return []
    article.id = old.id
    return [old]
  })
}

/** Tells apart what is new, what was edited and what needs no work. */
async function compare(db: Db, feed: Target, incoming: Incoming[], now: number, round: Round) {
  const lists = await Promise.all(
    chunk(incoming.map(({ id }) => id)).map((ids) =>
      db.all<Known & { isGone: number }>(
        `SELECT id, title, excerpt, content, feed_id AS feedId, 0 AS isGone FROM articles WHERE id IN (${marks(ids.length)})
          UNION ALL SELECT id, '', '', '', '', 1 FROM gone WHERE id IN (${marks(ids.length)})`,
        [...ids, ...ids],
      ),
    ),
  )
  const rows = lists.flat()
  const known = new Map<string, Known>(
    rows.filter(({ isGone }) => !isGone).map((row) => [row.id, row]),
  )
  const gone = new Set(rows.filter(({ isGone }) => isGone).map(({ id }) => id))
  // A file may still have what was removed here. An email comes only once, also when someone moves an old one.
  const isAgain = feed.fetched_at && !isMail(feed.id)
  if (isAgain) {
    round.keepDays ??= longestKeep(db)
    const strange = incoming.filter(({ id }) => !known.has(id) && !gone.has(id))
    for (const old of await recognize(db, feed, incoming, strange)) known.set(old.id, old)
  }
  const listed = new Set<string>(JSON.parse(feed.listed ?? '[]'))
  const cutoff = round.keepDays && isAgain ? now - (await round.keepDays) * day : 0
  return {
    fresh: incoming.filter(
      ({ id, publishedAt }) =>
        !known.has(id) && !gone.has(id) && !listed.has(id) && publishedAt >= cutoff,
    ),
    edited: incoming.flatMap((article) => {
      const old = known.get(article.id)
      // Nobody can change an email that was sent.
      if (!old || isMail(feed.id)) return []
      const isOwn = old.feedId === feed.id
      const isSame =
        isOwn &&
        old.title === article.title &&
        old.content === article.content.slice(0, maxContent) &&
        (!old.url || old.url === article.url)
      // A teaser from the website stays where the feed has none.
      return isSame ? [] : [{ ...article, excerpt: article.excerpt || (isOwn ? old.excerpt : '') }]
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
  // A private email is no report on what happened, even when it has the same words.
  const recent = isMail(feed.id)
    ? []
    : items.filter(({ publishedAt }) => publishedAt > now - 3 * day)
  if (recent.length > 0) {
    round.stories ??= await Stories.of(await recentItems(db, now))
    await round.stories.assign(recent)
  }
  return items
}

async function recentItems(db: Db, now: number): Promise<StoryItem[]> {
  const rows = await db.all<Omit<StoryItem, 'terms'> & { terms: string }>(
    `SELECT id, feed_id AS feedId, story_id AS storyId, terms, published_at AS publishedAt FROM articles
      WHERE published_at > ? AND ${isNoMail('feed_id')} ORDER BY published_at DESC LIMIT 2000`,
    [now - 3 * day],
  )
  return rows.map((row) => ({ ...row, terms: readTerms(row.terms) }))
}

function insertion(
  article: Incoming & StoryItem,
  lang: string | undefined,
  now: number,
): Statement[] {
  return [
    {
      sql: `INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, excerpt, content, author, image_url, lang, tags,
        words, published_at, fetched_at, story_id, terms, image_small) VALUES (${marks(17)})`,
      params: [
        article.id,
        article.feedId,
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
        article.storyId,
        writeTerms(article.terms),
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
        sql: `UPDATE marks SET bookmarked_at = coalesce(marks.bookmarked_at, c.bookmarked_at), note = coalesce(marks.note, c.note),
          saved_at = coalesce(marks.saved_at, c.saved_at), opened_at = coalesce(marks.opened_at, c.opened_at),
          read = max(marks.read, c.read), seconds = max(marks.seconds, c.seconds), updated_at = max(marks.updated_at, c.updated_at),
          bookmark_changed_at = max(marks.bookmark_changed_at, c.bookmark_changed_at),
          note_changed_at = max(marks.note_changed_at, c.note_changed_at), muted = 0
          FROM marks c WHERE c.user_id = marks.user_id AND c.article_id = ? AND marks.article_id = ?`,
        params: [id, article],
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
      {
        sql: 'DELETE FROM articles_fts WHERE rowid = (SELECT n FROM articles WHERE id = ?)',
        params: [id],
      },
      { sql: 'DELETE FROM articles WHERE id = ?', params: [id] },
    ])
  }
}
