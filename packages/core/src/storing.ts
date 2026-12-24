import { breathe } from './breathe.ts'
import { isOtherText, isOtherTitle } from './content/edits.ts'
import { parseContent } from './content/nodes.ts'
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
import { keepVersions } from './versions.ts'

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

/** An article whose feed sends it in another form than before. */
interface Changed {
  article: Incoming
  /** Someone changed the words of the title or of the text. Else it is only another date, counter or link. */
  edit?: 'title' | 'text'
  /** The whole text that was loaded from the website belongs to the text before. */
  isOutdated: boolean
}

/** What a visit brought, next to what is here already. */
interface Found {
  fresh: Incoming[]
  changed: Changed[]
  /** Articles whose whole text may be an old one, because the feed gave them a later date. */
  redated: string[]
  /** The texts that go, as far as someone edited them. */
  versions: Statement[]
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
  { fresh, changed, redated, versions, rules, lang }: Found,
  round: Round,
  rest: Statement[],
): Promise<{ stored: Promise<number> }> {
  const { db, host, emit } = system
  const now = system.now()
  const items = await toItems(db, feed, fresh, now, round)
  const news = fresh.map((article, index) => ({ ...article, ...(items[index] as StoryItem) }))
  const statements = [
    ...news.flatMap((article) => insertion(article, lang, now)),
    ...versions,
    ...changed.flatMap((change) => correction(change, feed.id, now)),
    ...redated.map((id) => ({
      sql: 'UPDATE articles SET full_outdated = 2 WHERE id = ? AND full_outdated = 0',
      params: [id],
    })),
    ...(await ruleStatements(db, feed, rules, news, now)),
    ...rest,
  ]
  const store = async () => {
    await runAll(db, statements)
    // On a device, nobody else can have brought one.
    if (fresh.length > 0 && host.kind === 'server') await adoptCopies(db, feed)
    if (versions.length + redated.length > 0) emit({ type: 'changed', topics: ['articles'] })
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
  content: string
  feedId: string
  words: number
  /** When its whole text was loaded, as long as that still counts. */
  wholeAt: number | null
  hasWhole: number
  /** Another device brought it as a bookmark, and the feed sends it here for the first time. */
  isCopy: number
  isGone: number
}

/** Tells apart what is new, what changed and what needs no work. */
async function compare(db: Db, feed: Target, incoming: Incoming[], now: number, round: Round) {
  const lists = await Promise.all(
    chunk(incoming.map(({ id }) => id)).map((ids) =>
      db.all<Known>(
        `SELECT id, title, content, feed_id AS feedId, words, CASE WHEN full_outdated = 0 THEN full_at END AS wholeAt,
            full_content IS NOT NULL AS hasWhole, terms = '' AS isCopy, 0 AS isGone FROM articles WHERE id IN (${marks(ids.length)})
          UNION ALL SELECT id, '', '', '', 0, NULL, 0, 0, 1 FROM gone WHERE id IN (${marks(ids.length)})`,
        [...ids, ...ids],
      ),
    ),
  )
  const rows = lists.flat()
  const known = new Map(rows.filter(({ isGone }) => !isGone).map((row) => [row.id, row]))
  const gone = new Set(rows.filter(({ isGone }) => isGone).map(({ id }) => id))
  if (feed.fetched_at) round.keepDays ??= longestKeep(db)
  const cutoff = round.keepDays && feed.fetched_at ? now - (await round.keepDays) * day : 0
  const changed = await changesOf(feed, incoming, known)
  const edited = changed.flatMap(({ article, edit }) => (edit ? [article.id] : []))
  return {
    fresh: incoming.filter(
      ({ id, publishedAt }) => !known.has(id) && !gone.has(id) && publishedAt >= cutoff,
    ),
    changed,
    redated: incoming
      .filter(({ id, changedAt = 0 }) => changedAt > (known.get(id)?.wholeAt ?? Infinity))
      .map(({ id }) => id)
      .filter((id) => !edited.includes(id)),
    versions: await keepVersions(db, edited),
  }
}

/** Nobody edits so many articles at once. Then the feed itself is another one, such as with new advertisements. */
const manyEdits = 5

async function changesOf(
  feed: Target,
  incoming: Incoming[],
  known: Map<string, Known>,
): Promise<Changed[]> {
  const changed: Changed[] = []
  for (const article of incoming) {
    const old = known.get(article.id)
    const isMoved = old?.feedId !== feed.id
    const isSame =
      old?.title === article.title && old.content === article.content.slice(0, maxContent)
    if (!old || (isSame && !isMoved)) continue
    await breathe()
    const edit = isMoved || old.isCopy ? undefined : editOf(old, article)
    // From now on the feed sends only the beginning, and what is here takes the place of the whole text.
    const isCut = !old.hasWhole && old.words >= teaserWords && article.words < teaserWords
    changed.push({ article, edit, isOutdated: isMoved || Boolean(old.isCopy) || isCut })
  }
  const texts = changed.filter(({ edit }) => edit === 'text').length
  const isOtherFeed = texts >= manyEdits && texts > known.size / 2
  return changed.map(({ article, edit, isOutdated }) =>
    edit && !(isOtherFeed && edit === 'text')
      ? { article, edit, isOutdated: true }
      : { article, isOutdated },
  )
}

function editOf(old: Known, { title, content, url }: Incoming): Changed['edit'] {
  if (isOtherTitle(old.title, title)) return 'title'
  return isOtherText(parseContent(old.content, url), parseContent(content, url))
    ? 'text'
    : undefined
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
  const rows = await db.all<Omit<StoryItem, 'terms'> & { terms: string }>(
    `SELECT id, feed_id AS feedId, story_id AS storyId, terms, published_at AS publishedAt FROM articles
      WHERE published_at > ? ORDER BY published_at DESC LIMIT 2000`,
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

function correction(
  { article, edit, isOutdated }: Changed,
  feedId: string,
  now: number,
): Statement[] {
  return [
    {
      // It may have been one person's bookmark until now, see sync.ts. Then nothing they wrote into it may stay.
      sql: `UPDATE articles SET url = ?, title = ?, excerpt = ?, content = ?, tags = ?,
        author = CASE WHEN feed_id = ? THEN coalesce(?, author) ELSE ? END,
        image_url = CASE WHEN feed_id = ? THEN coalesce(?, image_url) ELSE ? END,
        full_content = CASE WHEN feed_id = ? THEN
          coalesce(full_content, CASE WHEN words >= ${teaserWords} AND ? < ${teaserWords} THEN content END) END,
        words = CASE WHEN ? OR full_content IS NULL OR full_outdated = 1 THEN ? ELSE words END,
        full_outdated = CASE WHEN ? THEN 1 ELSE full_outdated END, is_whole = CASE WHEN ? THEN 0 ELSE is_whole END,
        edited_at = CASE WHEN ? THEN ? ELSE edited_at END,
        published_at = CASE WHEN feed_id = ? THEN published_at ELSE ? END, feed_id = ? WHERE id = ?`,
      params: [
        article.url ?? null,
        article.title,
        article.excerpt,
        article.content.slice(0, maxContent),
        JSON.stringify(article.tags),
        ...[article.author, article.imageUrl].flatMap((value) => [
          feedId,
          value ?? null,
          value ?? null,
        ]),
        feedId,
        article.words,
        Number(isOutdated),
        article.words,
        Number(isOutdated),
        Number(isOutdated),
        Number(Boolean(edit)),
        now,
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
        ['versions', 'article_id'],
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
