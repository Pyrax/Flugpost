import { htmlToText } from './content/text.ts'
import type { Context } from './context.ts'
import { chunk } from './db.ts'
import { matches, type RuleSpec, readSpec } from './rules.ts'

const day = 86_400_000
/** Enough for what is still on the screens. Older articles have been seen. */
const reach = 4000

interface Candidate {
  id: string
  title: string
  /** What an AI wrote instead. People see this one, so rules count for both. */
  newTitle: string | null
  newExcerpt: string | null
  content: string
  author: string | null
  tags: string
  feedId: string
  folderId: string | null
  muted: number
  /** Bookmarked or with a note. What someone keeps on purpose is never hidden. */
  isKept: number
}

/** Goes through recent articles of one person in small portions, or through everything that is hidden. */
async function* recent(
  { db, userId, now }: Context,
  days: number,
  isHidden = false,
): AsyncGenerator<Candidate> {
  let cursor = { time: Number.MAX_SAFE_INTEGER, id: '' }
  for (let seen = 0; seen < reach || isHidden; ) {
    const rows = await db.all<Candidate & { time: number }>(
      `SELECT a.id, a.title, t.title AS newTitle, t.excerpt AS newExcerpt, substr(a.content, 1, 30000) AS content, a.author, a.tags, a.feed_id AS feedId,
        s.folder_id AS folderId, ifnull(m.muted, 0) AS muted,
        (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) AS isKept, a.published_at AS time FROM articles a
        JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
        LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id
        LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
        WHERE ${isHidden ? 'm.muted = 1 AND ' : ''}a.published_at > ? AND (a.published_at < ? OR (a.published_at = ? AND a.id > ?)) ORDER BY a.published_at DESC, a.id LIMIT 250`,
      [userId, userId, userId, now() - days * day, cursor.time, cursor.time, cursor.id],
    )
    yield* rows
    const last = rows.at(-1)
    if (!last || rows.length < 250) return
    cursor = last
    seen += rows.length
  }
}

const isHit = (spec: RuleSpec, { content, tags, newTitle, newExcerpt, ...row }: Candidate) =>
  matches(spec, {
    ...row,
    title: [row.title, newTitle].filter(Boolean).join('\n'),
    // Reading a whole article is only needed when the text counts.
    text:
      spec.fields.includes('text') && spec.terms.length > 0
        ? `${newExcerpt ?? ''}\n${htmlToText(content)}`
        : '',
    tags: JSON.parse(tags),
  })

/** Makes the mute rules count for articles that are already here. Returns how many more or fewer are hidden now. */
export async function applyMutes(context: Context): Promise<{ hidden: number; back: number }> {
  const { db, userId, changed } = context
  const rules = await db.all<{ spec: string }>(
    "SELECT spec FROM rules WHERE user_id = ? AND kind = 'mute' AND enabled = 1 AND deleted = 0",
    [userId],
  )
  const specs = rules.flatMap(({ spec }) => readSpec(spec) ?? [])
  const changes: { id: string; muted: boolean }[] = []
  const check = (article: Candidate) => {
    const muted = !article.isKept && specs.some((spec) => isHit(spec, article))
    if (muted !== (article.muted === 1)) changes.push({ id: article.id, muted })
  }
  const seen = new Set<string>()
  for await (const article of recent(context, 45)) {
    seen.add(article.id)
    check(article)
  }
  // Without its rule, even something that was hidden long ago comes back.
  for await (const article of recent(context, 36_500, true))
    if (!seen.has(article.id)) check(article)
  for (const part of chunk(changes))
    await db.batch(
      part.map(({ id, muted }) => ({
        // The time stays, because hiding is not something other devices need to hear about.
        sql: `INSERT INTO marks (user_id, article_id, muted, updated_at) VALUES (?, ?, ?, 0)
          ON CONFLICT (user_id, article_id) DO UPDATE SET muted = excluded.muted`,
        params: [userId, id, Number(muted)],
      })),
    )
  if (changes.length > 0) changed('articles', 'feeds')
  const hidden = changes.filter(({ muted }) => muted).length
  return { hidden, back: changes.length - hidden }
}

/** Shows what a rule would have found in the last week, so that nobody has to guess whether it works. */
export async function tryRule(
  context: Context,
  spec: RuleSpec,
): Promise<{ count: number; titles: string[] }> {
  const titles: string[] = []
  let count = 0
  for await (const article of recent(context, 7)) {
    if (!isHit(spec, article)) continue
    count++
    if (titles.length < 3) titles.push(article.newTitle ?? article.title)
  }
  return { count, titles }
}
