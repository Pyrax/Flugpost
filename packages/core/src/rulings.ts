import { breathe } from './breathe.ts'
import { htmlToText } from './content/text.ts'
import type { Context } from './context.ts'
import { chunk, type Db, first, marks, runAll, type Statement } from './db.ts'
import { isMail } from './mail/privacy.ts'
import { isNews, noticeStatement } from './notices.ts'
import { matches, type RuleSpec, readSpec } from './rules.ts'
import { storeInTurn } from './turns.ts'

const day = 86_400_000

/** An article as rules see it. */
export interface Fresh {
  id: string
  title: string
  text: string
  author?: string | null
  tags: string[]
  excerpt: string
  storyId: string
}

/** What an AI wrote for one person instead. */
export interface Written {
  userId: string
  title: string | null
  excerpt: string | null
}

export type Judged = Fresh & { before?: Fresh; written?: Written[] }

interface Feed {
  id: string
  fetched_at: number | null
}

export interface Rule {
  user_id: string
  id: string
  kind: string
  name: string
  spec: string
  updated_at: number
  folder_id: string | null
  outlet: string
  /** Whether an AI may read a feed of emails. */
  outside: number | null
}

/** The rules of everyone who reads this feed, or only those of one person. */
export const rulesFor = (db: Db, feedId: string, userId?: string) =>
  db.all<Rule>(
    `SELECT r.user_id, r.id, r.kind, r.name, r.spec, r.updated_at, s.folder_id, coalesce(s.title, f.title) AS outlet, s.options ->> 'outside' AS outside FROM rules r
      JOIN subscriptions s ON s.user_id = r.user_id AND s.feed_id = ? AND s.deleted = 0 JOIN feeds f ON f.id = s.feed_id
      WHERE r.enabled = 1 AND r.deleted = 0 ${userId ? 'AND r.user_id = ?' : ''}`,
    userId ? [feedId, userId] : [feedId],
  )

/** Nobody is told about what is hidden, and a bookmark is never hidden. So alerts come last. */
const order = ['mute', 'save', 'alert']

/** What a rule does with an article. */
type Ruling = Statement & { articleId: string }

/** Hides muted articles, bookmarks wanted ones and raises alerts for each reader of the feed, except about their `past`. */
export async function ruleStatements(
  db: Db,
  feed: Feed,
  rules: Rule[],
  fresh: Judged[],
  now: number,
  past = new Map<string, Set<string>>(),
): Promise<Ruling[]> {
  const statements: Ruling[] = []
  const hidden = new Set<string>()
  for (const rule of rules.toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
    // A damaged rule of one person must not stop the feed for everyone.
    const spec = readSpec(rule.spec)
    if (!spec) continue
    const old = rule.kind === 'mute' ? undefined : past.get(rule.user_id)
    const meant = old?.size ? fresh.filter(({ id }) => !old.has(id)) : fresh
    const hits = await hitsOf(spec, feed, rule, meant)
    if (hits.length === 0) continue
    const keyOf = ({ id }: Fresh) => `${rule.user_id} ${id}`
    if (rule.kind === 'mute') {
      statements.push(...hits.map((hit) => hiding(rule, hit)))
      for (const hit of hits) hidden.add(keyOf(hit))
    }
    // The first visit brings old articles. Those are not news.
    else if (!feed.fetched_at) continue
    else if (rule.kind === 'save') {
      statements.push(...hits.map((hit) => bookmark(rule, hit, now)))
      for (const hit of hits) hidden.delete(keyOf(hit))
    } else {
      const wanted = askable(feed, rule, spec)
      const shown = hits.filter((hit) => !hidden.has(keyOf(hit)))
      if (wanted) statements.push(...(await alerts(db, rule, wanted, shown, now)))
    }
  }
  return statements
}

/** No AI may be asked about a private email. So the words decide alone, and without any, nothing does. */
export const askable = (
  feed: Pick<Feed, 'id'>,
  rule: Pick<Rule, 'outside'>,
  spec: RuleSpec,
): RuleSpec | false =>
  !isMail(feed.id) || rule.outside || !spec.question
    ? spec
    : spec.terms.length > 0 && { ...spec, question: undefined }

/** What an alert needs to know. */
type Teller = Pick<Rule, 'user_id' | 'id' | 'name' | 'outlet'>
export type Hit = Pick<Fresh, 'id' | 'title' | 'storyId'>

/** Without those that were hidden before, such as when a teaser or a title by an AI came later. */
async function notMuted(db: Db, rule: Teller, hits: Hit[]): Promise<Hit[]> {
  const muted = await db.all<{ id: string }>(
    'SELECT article_id AS id FROM marks WHERE user_id = ? AND muted = 1 AND article_id IN (SELECT value FROM json_each(?))',
    [rule.user_id, JSON.stringify(hits.map(({ id }) => id))],
  )
  return hits.filter(({ id }) => !muted.some((one) => one.id === id))
}

async function hitsOf(
  spec: RuleSpec,
  feed: Feed,
  { folder_id: folderId, user_id: userId, kind }: Rule,
  fresh: Judged[],
): Promise<Judged[]> {
  const isHit = ({ excerpt, text, ...article }: Fresh) =>
    matches(spec, { ...article, text: `${excerpt}\n${text}`, feedId: feed.id, folderId })
  const hits: Judged[] = []
  /** Filters count for both, as in `muting.ts`. */
  const isHitAsWritten = ({ written, ...article }: Judged) => {
    const mine = kind === 'mute' && written?.find((text) => text.userId === userId)
    if (!mine) return false
    const title = `${article.title}\n${mine.title ?? ''}`
    return isHit({ ...article, title, excerpt: `${mine.excerpt ?? ''}\n${article.excerpt}` })
  }
  for (const article of fresh) {
    const isMeant = isHit(article) || isHitAsWritten(article)
    if (isMeant && !(article.before && isHit(article.before))) hits.push(article)
    await breathe()
  }
  return hits
}

const hiding = (rule: Rule, hit: Fresh): Ruling => ({
  articleId: hit.id,
  sql: `INSERT INTO marks (user_id, article_id, muted, updated_at) VALUES (?, ?, 1, 0)
    ON CONFLICT (user_id, article_id) DO UPDATE SET muted = bookmarked_at IS NULL AND note IS NULL`,
  params: [rule.user_id, hit.id],
})

/** The oldest change of all, so that it never undoes what the person did with the article on another device. */
const bookmark = (rule: Rule, hit: Fresh, now: number): Ruling => ({
  articleId: hit.id,
  sql: `INSERT INTO marks (user_id, article_id, bookmarked_at, saved_at, bookmark_changed_at, updated_at)
    SELECT ?, id, ?, ?, 1, 0 FROM articles WHERE id = ?
    ON CONFLICT (user_id, article_id) DO UPDATE SET bookmarked_at = excluded.bookmarked_at, muted = 0,
    saved_at = excluded.saved_at, bookmark_changed_at = excluded.bookmark_changed_at
    WHERE marks.bookmark_changed_at < excluded.bookmark_changed_at`,
  params: [rule.user_id, now, now, hit.id],
})

/** How many more alerts a rule may send today. */
export async function alertsLeft(
  db: Db,
  userId: string,
  ruleId: string,
  { maxPerDay }: RuleSpec,
  now: number,
): Promise<number> {
  const sent = await first<{ count: number }>(
    db,
    "SELECT count(*) AS count FROM notices WHERE user_id = ? AND rule_id = ? AND status IN ('new', 'seen') AND created_at > ? AND created_at <= ?",
    [userId, ruleId, now - day, now],
  )
  return maxPerDay - (sent?.count ?? 0)
}

export async function alerts(
  db: Db,
  rule: Teller,
  spec: RuleSpec,
  all: Hit[],
  now: number,
): Promise<Ruling[]> {
  const hits = await notMuted(db, rule, all)
  let left = await alertsLeft(db, rule.user_id, rule.id, spec, now)
  // One story is one alert, however many outlets report on it.
  const told = await toldStories(db, rule, hits)
  // What was read on another device already is only listed under Alerts.
  const read = await readBy(db, rule.user_id, hits)
  const statements: Ruling[] = []
  for (const hit of hits) {
    if (told.has(hit.storyId)) continue
    told.add(hit.storyId)
    const fresh = read.has(hit.id) ? 'seen' : 'new'
    const status = spec.question ? 'asking' : left-- > 0 ? fresh : 'held'
    const notice = noticeStatement({
      userId: rule.user_id,
      kind: 'alert',
      title: hit.title,
      body: `${rule.name} · ${rule.outlet}`,
      articleId: hit.id,
      ruleId: rule.id,
      status,
      now,
    })
    statements.push({ articleId: hit.id, ...notice })
  }
  return statements
}

async function readBy(db: Db, userId: string, hits: Hit[]): Promise<Set<string>> {
  const rows = await db.all<{ id: string }>(
    `SELECT article_id AS id FROM marks WHERE user_id = ? AND read = 1
      AND article_id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify(hits.map(({ id }) => id))],
  )
  return new Set(rows.map(({ id }) => id))
}

/** Stories a rule has reported already. */
async function toldStories(db: Db, rule: Teller, hits: Hit[]): Promise<Set<string>> {
  const told = new Set<string>()
  for (const part of chunk(hits.map(({ storyId }) => storyId))) {
    const rows = await db.all<{ storyId: string }>(
      `SELECT DISTINCT a.story_id AS storyId FROM articles a JOIN notices n ON n.article_id = a.id
        WHERE a.story_id IN (${marks(part.length)}) AND n.user_id = ? AND n.rule_id = ? AND n.status NOT IN ('rejected', 'unsure', 'withdrawn')`,
      [...part, rule.user_id, rule.id],
    )
    for (const { storyId } of rows) told.add(storyId)
  }
  return told
}

/** What takes the place of a title and a teaser. */
export interface NewText {
  id: string
  title: string | null
  summary: string | null
  /**
   * When another device wrote it. Then only alerts count that were there by that time, as on the other device. Filters
   * have looked at it already, and a bookmark comes from there by itself.
   */
  writtenAt?: number
}

/**
 * Rules also count for what an AI wrote for one person, such as an English title for a Japanese article, and for a
 * teaser from the website.
 * Whatever the original matched was already handled when the article arrived. Returns the articles that a rule found now.
 */
export const judgeRewritten = (
  person: Pick<Context, 'db' | 'userId' | 'now'>,
  texts: NewText[],
): Promise<string[]> => storeInTurn(person.db, () => judgeInTurn(person, texts))

async function judgeInTurn(
  { db, userId, now }: Pick<Context, 'db' | 'userId' | 'now'>,
  texts: NewText[],
): Promise<string[]> {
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
    // Begins with the articles. With many of them, SQLite would else go through all that the person follows.
    `SELECT a.id, a.story_id AS storyId, a.feed_id AS feedId, a.title, a.excerpt, substr(a.content, 1, 30000) AS content, a.author, a.tags,
      ${isNews} AS isNews FROM articles a CROSS JOIN feeds f ON f.id = a.feed_id
      CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0 WHERE a.id IN (${marks(texts.length)})`,
    [userId, ...texts.map(({ id }) => id)],
  )
  const written = new Map(texts.map((text) => [text.id, text]))
  const found: string[] = []
  for (const [feedId, articles] of Map.groupBy(rows, (row) => row.feedId)) {
    const all = await rulesFor(db, feedId, userId)
    for (const { isNews, content, ...row } of articles) {
      const { title, summary, writtenAt } = written.get(row.id) ?? {}
      const rules = all.filter(
        ({ kind, updated_at }) =>
          !writtenAt || (isNews && kind === 'alert' && updated_at <= writtenAt),
      )
      // Reading a long article takes a while.
      if (rules.length === 0) continue
      const before = { ...row, text: htmlToText(content), tags: JSON.parse(row.tags) }
      const after = { ...before, title: title ?? row.title, text: summary ?? '', before }
      const feed = { id: feedId, fetched_at: isNews || null }
      // One after the other, so that an alert counts for the next article: one for each story, and so many a day.
      const rulings = await ruleStatements(db, feed, rules, [after], now())
      await runAll(db, rulings)
      if (rulings.length > 0) found.push(row.id)
    }
  }
  return found
}
