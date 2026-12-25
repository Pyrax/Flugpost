import { additions } from './additions.ts'
import { forgetStatements } from './ai/forgotten.ts'
import { breathe } from './breathe.ts'
import { isOtherStart, isOtherText, isOtherTitle } from './content/edits.ts'
import { type Node, parseContent } from './content/nodes.ts'
import { beginning, htmlToText, readable } from './content/text.ts'
import { lacksWords, teaserWords, textOf as textThatCounts } from './content/whole.ts'
import type { System } from './context.ts'
import { chunk, type Db, first, marks, runAll, type Statement } from './db.ts'
import { isPage } from './feed/page.ts'
import { articleId, type ParsedArticle, type ParsedFeed } from './feed/parse.ts'
import { mayShow } from './http.ts'
import { hashId, personOf, realId } from './id.ts'
import {
  announceRulings,
  followNewMutes,
  followNewTitles,
  judgeEarlier,
  withBefore,
  withTitles,
} from './judging.ts'
import { keepPictures } from './mail/pictures.ts'
import { isMail, isNoMail } from './mail/privacy.ts'
import { movingNotes } from './notes.ts'
import { longestKeep } from './prune.ts'
import { isAlone, unlessMarked } from './readers.ts'
import { ruleStatements, rulesFor } from './rulings.ts'
import { indexAgainStatement, indexStatement } from './search.ts'
import { readTerms, Stories, type StoryItem, termsOf, writeTerms } from './stories.ts'
import { keepVersions, settleEdits } from './versions.ts'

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
  /** Another version of the app has read the file the last time. */
  isParserNew?: boolean
}

type Incoming = ParsedArticle & { id: string; publishedAt: number }

/** An article whose feed sends it in another form than before. */
interface Changed {
  article: Incoming
  /** Someone changed the words of the title or of the text. Else it is only another date, counter or link. */
  isEdit: boolean
  /** What else than the text far below is edited. An AI wrote its title and summary from that, and may be wrong now. */
  retold?: 'title' | 'start'
  /** The whole text that was loaded from the website belongs to the text before. */
  isOutdated: boolean
  /** From now on the feed sends only the beginning, and what is here becomes the whole text. */
  isCut: boolean
  /** Here was a bookmark from another device with an older or newer text. */
  isNew: boolean
  old: Known
}

/** What a visit brought, next to what is here already. */
export interface Found {
  fresh: Incoming[]
  changed: Changed[]
  /** Articles whose whole text may be an old one, because the feed gave them a later date. */
  redated: string[]
  /** The texts that go, as far as someone edited them, and what is known now about articles that stay as they are. */
  versions: Statement[]
  /** The ids of all articles without a date. */
  undated: string[]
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
  const changes = await compare(db, feed, incoming, now, round)
  return { ...changes, undated: ids, lang: parsed.lang }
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
  { fresh, changed, redated, versions, lang }: Found,
  round: Round,
  rest: Statement[],
): Promise<{ stored: Promise<number> }> {
  const { db, host, emit } = system
  const now = system.now()
  // Cloudflare counts every row that is read, and this happens in each minute with news.
  const compared = host.visitsAtOnce ? 1000 : 2000
  const items = await toItems(db, feed, fresh, now, round, compared)
  const news = fresh.map((article, index) => ({ ...article, ...(items[index] as StoryItem) }))
  const past = await pastOf(db, feed, fresh, now)
  const edited = changed.filter(({ isEdit }) => isEdit)
  const judged = [...fresh, ...edited.map(({ article }) => article)].map(({ id }) => id)
  // Not while the feed waits for its turn, because someone may change them in the meantime.
  const rules = judged.length > 0 ? await rulesFor(db, feed.id) : []
  // Reading a long article takes a while, so not without a rule.
  const edits = rules.length > 0 ? edited.map(withBefore) : []
  const titled = await withTitles(db, rules, news)
  const rulings = Map.groupBy(
    // All at once, because a story of both is one alert.
    await ruleStatements(db, feed, rules, [...titled, ...edits], now, past),
    ({ articleId }) => articleId,
  )
  const statements = [
    // Nobody read them, so this mark has no time, as the ones of a first visit. It comes before the article, because
    // only new articles get one, and the app may be closed in between.
    ...[...past].map(([userId, ids]) => ({
      sql: `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT ?, value, 1, 0 FROM json_each(?) WHERE true
        ${unlessMarked}`,
      params: [userId, JSON.stringify([...ids])],
    })),
    // The same goes for what the rules say.
    ...news.map((article) => [
      ...insertion(article, lang, now),
      ...(rulings.get(article.id) ?? []),
    ]),
    ...versions,
    ...changed.map((change) => [
      ...correction(change, feed.id, now),
      ...(rulings.get(change.article.id) ?? []),
    ]),
    ...redated.map((id) => ({
      sql: 'UPDATE articles SET full_outdated = 2 WHERE id = ? AND full_outdated = 0',
      params: [id],
    })),
    ...rest,
  ]
  const store = async () => {
    await keepPictures(db, fresh)
    await runAll(db, statements)
    if (judged.length > 0) await followNewMutes(system, feed.id, rules, judged)
    await followNewTitles(system, rules, titled)
    await judgeEarlier(system, rules, news)
    // On a device, nobody else can have brought one.
    const adopted =
      fresh.length > 0 && host.kind === 'server' ? await adoptCopies(db, feed, now) : []
    // The versions of a new article or bookmark may have come from another device before.
    await settleEdits(db, [
      ...[...fresh, ...changed.map(({ article }) => article)].map(({ id }) => id),
      ...adopted,
    ])
    if (versions.length + redated.length > 0) emit({ type: 'changed', topics: ['articles'] })
    else if (changed.length > 0) emit({ type: 'changed', topics: ['texts'] })
    await announceRulings(
      system,
      edited.map(({ article }) => article.id).filter((id) => rulings.has(id)),
    )
    return fresh.length
  }
  const stored = store()
  // Alerts are counted and emails looked up in the database. The other stories are in the round already, and writing
  // takes a phone long.
  if (isMail(feed.id) || rules.some(({ kind }) => kind === 'alert')) await stored
  return { stored }
}

/**
 * What came before the last visit and is older than someone keeps articles is no news for them. It was removed here, and
 * comes back because they keep articles for longer from now on, or because the website gave it another id.
 */
async function pastOf(db: Db, feed: Target, fresh: Incoming[], now: number) {
  const last = isMail(feed.id) ? 0 : (feed.fetched_at ?? 0)
  const old = fresh.filter(({ publishedAt }) => publishedAt < Math.min(last, now - 7 * day))
  const readers = old.length
    ? await db.all<{ userId: string; days: number }>(
        `SELECT s.user_id AS userId, ifnull(x.value, 90) + 0 AS days FROM subscriptions s
          LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'keepDays' WHERE s.feed_id = ? AND s.deleted = 0`,
        [feed.id],
      )
    : []
  return new Map(
    readers.map(({ userId, days }) => {
      const since = now - Math.min(90, days || 90) * day
      const ids = old.filter(({ publishedAt }) => publishedAt < since).map(({ id }) => id)
      return [userId, new Set(ids)] as const
    }),
  )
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
  words: number
  /** When its whole text was loaded, as long as that still counts. */
  wholeAt: number | null
  hasWhole: number
  storyId: string
  discussion: string | null
  /** Another device brought it as a bookmark, and the feed sends it here for the first time. */
  isCopy: number
  /** Only of an article that came with a new id. */
  url?: string
}

const facts = `id, title, excerpt, content, feed_id AS feedId, words, CASE WHEN full_outdated = 0 THEN full_at END AS wholeAt,
  full_content IS NOT NULL AS hasWhole, story_id AS storyId, discussion,
  terms = '' AS isCopy`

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
        `SELECT ${facts}, url, published_at AS publishedAt FROM articles
          WHERE feed_id = ? AND url IS NOT NULL AND ${needsDate ? 'published_at' : 'title'} IN (${marks(part.length)})`,
        [feed.id, ...part.map(({ publishedAt, title }) => (needsDate ? publishedAt : title))],
      ),
    ),
  )
  const listed = new Set(incoming.map(({ id }) => id))
  const others = lists.flat().filter(({ id }) => !listed.has(id))
  // The place on the website stays the same, also when the website has another name. Older versions kept the hyphens that
  // nobody sees in a title.
  const keyOf = ({ url, title, publishedAt }: Pick<Incoming, 'url' | 'title' | 'publishedAt'>) =>
    url && `${needsDate && publishedAt} ${url.replace(/^\w+:\/\/[^/]*/, '')} ${readable(title)}`
  const old = new Map(others.map((article) => [keyOf(article), article]))
  return strange.flatMap((article) => {
    const same = article.url && old.get(keyOf(article))
    if (!same) return []
    article.id = same.id
    return [same]
  })
}

/** Tells apart what is new, what was edited and what needs no work. */
async function compare(db: Db, feed: Target, incoming: Incoming[], now: number, round: Round) {
  const lists = await Promise.all(
    chunk(incoming.map(({ id }) => id)).map((ids) =>
      db.all<Known & { isGone: number }>(
        `SELECT ${facts}, 0 AS isGone FROM articles WHERE id IN (${marks(ids.length)})
          UNION ALL SELECT id, '', '', '', '', 0, NULL, 0, '', NULL, 0, 1 FROM gone WHERE id IN (${marks(ids.length)})`,
        [...ids, ...ids],
      ),
    ),
  )
  const rows = lists.flat()
  const known = new Map<string, Known>(
    rows.filter(({ isGone }) => !isGone).map((row) => [row.id, row]),
  )
  const gone = new Set(rows.filter(({ isGone }) => isGone).map(({ id }) => id))
  // An email comes only once, also when someone moves an old one. A feed that starts anew may still have its articles.
  if (!isMail(feed.id)) {
    const strange = incoming.filter(({ id }) => !known.has(id) && !gone.has(id))
    for (const old of await recognize(db, feed, incoming, strange)) known.set(old.id, old)
  }
  // A file may still have what was removed here.
  const isAgain = feed.fetched_at && !isMail(feed.id)
  if (isAgain) round.keepDays ??= longestKeep(db)
  const listed = new Set<string>(JSON.parse(feed.listed ?? '[]'))
  const cutoff = round.keepDays && isAgain ? now - (await round.keepDays) * day : 0
  const changed = await changesOf(db, feed, incoming, known)
  const edited = changed.flatMap(({ article, isEdit }) => (isEdit ? [article.id] : []))
  return {
    fresh: incoming.filter(
      ({ id, publishedAt }) =>
        !known.has(id) && !gone.has(id) && !listed.has(id) && publishedAt >= cutoff,
    ),
    changed,
    redated: incoming
      .filter(({ id, changedAt = 0 }) => changedAt > (known.get(id)?.wholeAt ?? Infinity))
      .map(({ id }) => id)
      .filter((id) => !edited.includes(id)),
    versions: [
      ...(await keepVersions(db, edited)),
      ...incoming.flatMap((article) => additions(article, known.get(article.id), feed.isParserNew)),
    ],
  }
}

/** Nobody edits so many articles at once. Then the feed itself is another one, such as with new advertisements. */
const manyEdits = 5

/** A text that had to be cut may end somewhere else on the next visit. */
const textOf = (html: string) =>
  parseContent(html.length < maxContent ? html : html.slice(0, html.lastIndexOf('</p>')))

interface Whole {
  html: string
  isOutdated: number
}

const wholeOf = (db: Db, id: string) =>
  first<Whole>(
    db,
    'SELECT full_content AS html, full_outdated = 1 AS isOutdated FROM articles WHERE id = ?',
    [id],
  )

/** Whether the website has brought these words already. Then the feed may only have begun to send them. */
function hasBrought(whole: Whole | undefined, { words }: Incoming, text: Node[]): boolean {
  if (!whole || whole.isOutdated) return false
  const page = parseContent(whole.html)
  // A corrected teaser still begins like the article.
  return !isOtherText(page, text) && !(words < teaserWords && lacksWords(page, text))
}

/** What is other than before, still without the knowledge of what happened to the other articles. */
interface Difference extends Changed {
  isTitle: boolean
  isText: boolean
  /** The other words are among the first ones. */
  isStart: boolean
  whole: Whole | undefined
}

async function differenceOf(
  db: Db,
  feed: Target,
  article: Incoming,
  old: Known,
): Promise<Difference | undefined> {
  const isMoved = old.feedId !== feed.id
  const content = beginning(article.content, maxContent)
  const isSame =
    old.title === article.title && old.content === content && (!old.url || old.url === article.url)
  if (isSame && !isMoved && !old.isCopy) return undefined
  await breathe()
  const isOwn = !isMoved && !old.isCopy
  const whole = old.hasWhole ? await wholeOf(db, article.id) : undefined
  const isTitle = isOtherTitle(old.title, article.title)
  const [before, after] = [textOf(old.content), textOf(content)]
  const isText = isOtherText(before, after) && !hasBrought(whole, article, after)
  const isShort =
    old.content !== content &&
    !old.hasWhole &&
    old.words >= teaserWords &&
    article.words < teaserWords
  return {
    // A teaser from the website stays where the feed has none.
    article: { ...article, excerpt: article.excerpt || (isMoved ? '' : old.excerpt) },
    isTitle: isOwn && isTitle,
    isText: isOwn && isText,
    isStart: isText && isOtherStart(before, after),
    isEdit: false,
    isOutdated: isMoved || (old.isCopy === 1 && !isSame && !isShort),
    isCut: isShort,
    isNew: !isOwn && (isTitle || isText),
    old,
    whole,
  }
}

async function changesOf(
  db: Db,
  feed: Target,
  incoming: Incoming[],
  known: Map<string, Known>,
): Promise<Changed[]> {
  // Nobody can change an email that was sent.
  if (isMail(feed.id)) return []
  const found: Difference[] = []
  for (const article of incoming) {
    const old = known.get(article.id)
    const difference = old && (await differenceOf(db, feed, article, old))
    if (difference) found.push(difference)
  }
  const isRare = (part: 'isTitle' | 'isText') => {
    const count = found.filter((change) => change[part]).length
    return count < manyEdits || count <= known.size / 2
  }
  const counts = { isTitle: isRare('isTitle'), isText: isRare('isText') }
  // What only a better parser makes of the same words is no edit. Unless the feed says itself that there was one.
  const mayBeEdit = ({ changedAt = 0 }: Incoming) =>
    !feed.isParserNew || changedAt > (feed.fetched_at ?? Infinity)
  return found.map(({ isTitle, isText, isStart, whole, ...change }) => {
    const mayBe = mayBeEdit(change.article)
    const isNewTitle = mayBe && isTitle && counts.isTitle
    const isNewText = mayBe && isText && counts.isText
    const isEdit = isNewTitle || isNewText
    const retold: Changed['retold'] = isNewTitle
      ? 'title'
      : isNewText && isStart
        ? 'start'
        : undefined
    // The text from before is among the versions now, and may say what the website took back.
    const settled = isEdit ? { ...change, isEdit, retold, isOutdated: true, isCut: false } : change
    const longer = textThatCounts({
      content: '',
      full: settled.isCut ? change.old.content : (whole?.html ?? null),
      isOutdated: settled.isOutdated || whole?.isOutdated === 1,
      words: change.article.words,
    })
    // A search has to find what one sees, and that may be longer than what the feed sends now.
    return longer
      ? { ...settled, article: { ...settled.article, text: htmlToText(longer) } }
      : settled
  })
}

/** Finds out which new articles tell a story that another feed has too. */
async function toItems(
  db: Db,
  feed: Target,
  fresh: Incoming[],
  now: number,
  round: Round,
  compared: number,
): Promise<StoryItem[]> {
  const items: StoryItem[] = []
  for (const { id, url, title, excerpt, text, publishedAt } of fresh) {
    const terms = termsOf(title, excerpt, text)
    items.push({ id, feedId: feed.id, storyId: id, url, terms, publishedAt, began: publishedAt })
    await breathe()
  }
  // A private email is no report on what happened, even when it has the same words.
  if (isMail(feed.id)) return joinEmails(db, feed, items)
  const recent = items.filter(({ publishedAt }) => publishedAt > now - 3 * day)
  if (recent.length > 0) {
    round.stories ??= await Stories.of(await recentItems(db, now, compared))
    await round.stories.assign(recent)
  }
  return items
}

/** But the very same email in another feed of this person is one story with it. Their ids end in the same way. */
async function joinEmails(db: Db, feed: Target, items: StoryItem[]): Promise<StoryItem[]> {
  const twins = await db.all<{ id: string; storyId: string }>(
    `SELECT j.value AS id, a.story_id AS storyId FROM subscriptions s
      JOIN subscriptions o ON o.user_id = s.user_id AND o.feed_id <> s.feed_id AND NOT ${isNoMail('o.feed_id')}
      CROSS JOIN json_each(?) j JOIN articles a ON a.id = o.feed_id || substr(j.value, ?)
      WHERE s.feed_id = ? AND o.deleted = 0`,
    [JSON.stringify(items.map(({ id }) => id)), feed.id.length + 1, feed.id],
  )
  const stories = new Map(twins.map(({ id, storyId }) => [id, storyId]))
  return items.map((item) => ({ ...item, storyId: stories.get(item.id) ?? item.storyId }))
}

async function recentItems(db: Db, now: number, limit: number): Promise<StoryItem[]> {
  const rows = await db.all<Omit<StoryItem, 'terms'> & { terms: string }>(
    `SELECT id, feed_id AS feedId, story_id AS storyId, ifnull(url, '') AS url, terms, published_at AS publishedAt,
        iif(story_id = id, published_at, (SELECT min(b.published_at) FROM articles b WHERE b.story_id = articles.story_id)) AS began
      FROM articles WHERE published_at > ? AND ${isNoMail('feed_id')} ORDER BY published_at DESC LIMIT ?`,
    [now - 3 * day, limit],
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
        words, published_at, fetched_at, story_id, terms, image_small, discussion) VALUES (${marks(18)})`,
      params: [
        article.id,
        article.feedId,
        article.guid,
        article.url ?? null,
        article.title,
        article.excerpt,
        beginning(article.content, maxContent),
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
        article.discussion ?? null,
      ],
    },
    indexStatement(article.id, article.title, article.excerpt, article.text),
  ]
}

function correction(
  { article, isEdit, retold, isOutdated, isCut, isNew }: Changed,
  feedId: string,
  now: number,
): Statement[] {
  return [
    {
      // It may have been one person's bookmark until now, see sync.ts. Then nothing they wrote into it may stay.
      sql: `UPDATE articles SET url = ?, title = ?, excerpt = ?, content = ?, tags = ?,
        author = CASE WHEN feed_id = ? THEN coalesce(?, author) ELSE ? END,
        image_url = CASE WHEN feed_id = ? THEN coalesce(?, image_url) ELSE ? END,
        discussion = CASE WHEN feed_id = ? THEN coalesce(?, discussion) ELSE ? END,
        full_content = CASE WHEN feed_id = ? THEN coalesce(full_content, CASE WHEN ? THEN content END) END,
        words = CASE WHEN ? OR (? AND (full_content IS NULL OR full_outdated = 1)) THEN ? ELSE words END,
        full_outdated = CASE WHEN ? THEN 1 WHEN ? THEN 2 ELSE full_outdated END,
        full_at = CASE WHEN ? THEN fetched_at ELSE full_at END, fetched_at = CASE WHEN ? THEN ? ELSE fetched_at END,
        is_whole = CASE WHEN ? OR words > ? THEN 0 ELSE is_whole END,
        edited_at = CASE WHEN ? THEN ? ELSE edited_at END, terms = CASE WHEN terms = '' THEN ? ELSE terms END,
        published_at = CASE WHEN feed_id = ? THEN published_at ELSE ? END, feed_id = ? WHERE id = ?`,
      params: [
        article.url ?? null,
        article.title,
        article.excerpt,
        beginning(article.content, maxContent),
        JSON.stringify(article.tags),
        ...[article.author, article.imageUrl, article.discussion].flatMap((value) => [
          feedId,
          value ?? null,
          value ?? null,
        ]),
        feedId,
        Number(isCut),
        Number(isOutdated),
        Number(!isCut),
        article.words,
        Number(isOutdated),
        Number(isCut),
        Number(isCut),
        Number(isNew),
        now,
        Number(isOutdated),
        article.words,
        Number(isEdit),
        now,
        writeTerms(termsOf(article.title, article.excerpt, article.text)),
        feedId,
        article.publishedAt,
        feedId,
        article.id,
      ],
    },
    ...(retold ? forgetStatements(feedId, article.id, retold === 'title', now) : []),
    indexStatement(article.id, article.title, article.excerpt, article.text),
  ]
}

/**
 * People may have bookmarked an article before its feed came to this server, see sync.ts. Now their copies give way to
 * the article itself. Returns which articles that were.
 */
async function adoptCopies(db: Db, feed: Target, now: number): Promise<string[]> {
  const copies = await db.all<{ id: string; content: string; isLonger: number }>(
    `SELECT a.id, a.content, a.words >= ${teaserWords} AND b.words < ${teaserWords} AND b.full_content IS NULL AS isLonger
      FROM feeds f JOIN articles a ON a.feed_id = f.id JOIN articles b ON b.id = substr(a.id, 1, instr(a.id, '~') - 1)
      WHERE f.url > ? AND f.url < ? AND b.feed_id = ?`,
    // Every address of the form "feed#only-person".
    [`${feed.url}#only-`, `${feed.url}#only.`, feed.id],
  )
  if (copies.length === 0) return []
  const isOnly = await isAlone(db)
  for (const { id, content, isLonger } of copies) {
    // The website may no longer have the whole text. But what one person brought is not for the others to read.
    if (isLonger && !isOnly) continue
    const article = realId(id)
    await db.batch([
      ...(isLonger
        ? [
            {
              sql: 'UPDATE articles SET full_content = (SELECT content FROM articles WHERE id = ?), full_outdated = 2 WHERE id = ?',
              params: [id, article],
            },
            indexAgainStatement(article, htmlToText(content)),
          ]
        : []),
      // A filter may have made a mark for the article already. It must not cost a bookmark or a note.
      {
        sql: `UPDATE marks SET bookmarked_at = coalesce(marks.bookmarked_at, c.bookmarked_at), note = coalesce(marks.note, c.note),
          saved_at = coalesce(marks.saved_at, c.saved_at), opened_at = coalesce(marks.opened_at, c.opened_at),
          read = iif(c.updated_at > marks.updated_at, c.read, marks.read), seconds = max(marks.seconds, c.seconds), updated_at = max(marks.updated_at, c.updated_at),
          bookmark_changed_at = max(marks.bookmark_changed_at, c.bookmark_changed_at), muted = 0,
          original = iif(c.original_changed_at > marks.original_changed_at, c.original, marks.original),
          original_changed_at = max(marks.original_changed_at, c.original_changed_at)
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
      ...(await movingNotes(db, personOf(id), [[id, article]], now)),
      { sql: 'DELETE FROM marks WHERE article_id = ?', params: [id] },
      {
        sql: 'DELETE FROM articles_fts WHERE rowid = (SELECT n FROM articles WHERE id = ?)',
        params: [id],
      },
      { sql: 'DELETE FROM articles WHERE id = ?', params: [id] },
    ])
  }
  return [...new Set(copies.map(({ id }) => realId(id)))]
}
