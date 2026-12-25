import { breathe } from './breathe.ts'
import { htmlToText } from './content/text.ts'
import type { Context } from './context.ts'
import { chunk, type Db, first, marks, runAll, type Statement } from './db.ts'
import { isMail } from './mail/privacy.ts'
import { isNews, noticeStatement } from './notices.ts'
import { matches, type RuleSpec, readSpec } from './rules.ts'

const day = 86_400_000

/** An article as rules see it. */
interface Fresh {
  id: string
  title: string
  text: string
  author?: string | null
  tags: string[]
  excerpt: string
  storyId: string
}

type Judged = Fresh & { before?: Fresh }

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
  folder_id: string | null
  outlet: string
  /** Whether an AI may read a feed of emails. */
  outside: number | null
}

/** The rules of everyone who reads this feed, or only those of one person. */
export const rulesFor = (db: Db, feedId: string, userId?: string) =>
  db.all<Rule>(
    `SELECT r.user_id, r.id, r.kind, r.name, r.spec, s.folder_id, coalesce(s.title, f.title) AS outlet, s.options ->> 'outside' AS outside FROM rules r
      JOIN subscriptions s ON s.user_id = r.user_id AND s.feed_id = ? AND s.deleted = 0 JOIN feeds f ON f.id = s.feed_id
      WHERE r.enabled = 1 AND r.deleted = 0 ${userId ? 'AND r.user_id = ?' : ''}`,
    userId ? [feedId, userId] : [feedId],
  )

/** Nobody is told about what is hidden, and a bookmark is never hidden. So alerts come last. */
const order = ['mute', 'save', 'alert']

/** Hides muted articles, bookmarks wanted ones and raises alerts for each reader of the feed, except about their `past`. */
export async function ruleStatements(
  db: Db,
  feed: Feed,
  rules: Rule[],
  fresh: Judged[],
  now: number,
  past = new Map<string, Set<string>>(),
): Promise<Statement[]> {
  const statements: Statement[] = []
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
const askable = (feed: Feed, rule: Rule, spec: RuleSpec): RuleSpec | false =>
  !isMail(feed.id) || rule.outside || !spec.question
    ? spec
    : spec.terms.length > 0 && { ...spec, question: undefined }

/** Without those that were hidden before, such as when a teaser or a title by an AI came later. */
async function notMuted(db: Db, rule: Rule, hits: Fresh[]): Promise<Fresh[]> {
  const muted = await db.all<{ id: string }>(
    'SELECT article_id AS id FROM marks WHERE user_id = ? AND muted = 1 AND article_id IN (SELECT value FROM json_each(?))',
    [rule.user_id, JSON.stringify(hits.map(({ id }) => id))],
  )
  return hits.filter(({ id }) => !muted.some((one) => one.id === id))
}

async function hitsOf(
  spec: RuleSpec,
  feed: Feed,
  { folder_id: folderId }: Rule,
  fresh: Judged[],
): Promise<Judged[]> {
  const isHit = ({ excerpt, text, ...article }: Fresh) =>
    matches(spec, { ...article, text: `${excerpt}\n${text}`, feedId: feed.id, folderId })
  const hits: Judged[] = []
  for (const article of fresh) {
    if (isHit(article) && !(article.before && isHit(article.before))) hits.push(article)
    await breathe()
  }
  return hits
}

const hiding = (rule: Rule, hit: Fresh): Statement => ({
  sql: `INSERT INTO marks (user_id, article_id, muted, updated_at) VALUES (?, ?, 1, 0)
    ON CONFLICT (user_id, article_id) DO UPDATE SET muted = bookmarked_at IS NULL AND note IS NULL`,
  params: [rule.user_id, hit.id],
})

/** The oldest change of all, so that it never undoes what the person did with the article on another device. */
const bookmark = (rule: Rule, hit: Fresh, now: number): Statement => ({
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

async function alerts(
  db: Db,
  rule: Rule,
  spec: RuleSpec,
  all: Fresh[],
  now: number,
): Promise<Statement[]> {
  const hits = await notMuted(db, rule, all)
  let left = await alertsLeft(db, rule.user_id, rule.id, spec, now)
  // One story is one alert, however many outlets report on it.
  const told = await toldStories(db, rule, hits)
  const statements: Statement[] = []
  for (const hit of hits) {
    if (told.has(hit.storyId)) continue
    told.add(hit.storyId)
    const status = spec.question ? 'asking' : left-- > 0 ? 'new' : 'held'
    statements.push(
      noticeStatement({
        userId: rule.user_id,
        kind: 'alert',
        title: hit.title,
        body: `${rule.name} · ${rule.outlet}`,
        articleId: hit.id,
        ruleId: rule.id,
        status,
        now,
      }),
    )
  }
  return statements
}

/** Stories a rule has reported already. */
async function toldStories(db: Db, rule: Rule, hits: Fresh[]): Promise<Set<string>> {
  const told = new Set<string>()
  for (const part of chunk(hits.map(({ storyId }) => storyId))) {
    const rows = await db.all<{ storyId: string }>(
      `SELECT DISTINCT a.story_id AS storyId FROM articles a JOIN notices n ON n.article_id = a.id
        WHERE a.story_id IN (${marks(part.length)}) AND n.user_id = ? AND n.rule_id = ? AND n.status NOT IN ('rejected', 'unsure')`,
      [...part, rule.user_id, rule.id],
    )
    for (const { storyId } of rows) told.add(storyId)
  }
  return told
}

/**
 * Rules also count for what an AI wrote for one person, such as an English title for a Japanese article, and for a
 * teaser from the website.
 * Whatever the original matched was already handled when the article arrived.
 */
export async function judgeRewritten(
  { db, userId, now }: Pick<Context, 'db' | 'userId' | 'now'>,
  texts: { id: string; title: string | null; summary: string | null }[],
): Promise<void> {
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
      ${isNews} AS isNews FROM articles a JOIN feeds f ON f.id = a.feed_id
      JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0 WHERE a.id IN (${marks(texts.length)})`,
    [userId, ...texts.map(({ id }) => id)],
  )
  const written = new Map(texts.map((text) => [text.id, text]))
  for (const { feedId, isNews, content, ...row } of rows) {
    const before = { ...row, text: htmlToText(content), tags: JSON.parse(row.tags) }
    const { title, summary } = written.get(row.id) ?? {}
    const after = { ...before, title: title ?? row.title, text: summary ?? '', before }
    const feed = { id: feedId, fetched_at: isNews || null }
    const rules = await rulesFor(db, feedId, userId)
    // One after the other, so that an alert counts for the next article: one for each story, and so many a day.
    await runAll(db, await ruleStatements(db, feed, rules, [after], now()))
  }
}
