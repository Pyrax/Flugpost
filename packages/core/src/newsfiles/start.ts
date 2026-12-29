import type { Context } from '../context.ts'
import { isNoMail } from '../mail/privacy.ts'
import type { News } from './pack.ts'

/** As many letters go into one file. Packed, that are about 150 kB. */
export const pieceSize = 500_000
/** As many letters go into all parts of a start, unless there is not even one article of each feed in them. */
const most = 10 * pieceSize

/** SQL for the newest articles of a feed. As many stay on every device, however old they are, see prune.ts. */
export const newestOf = (feed: string) =>
  `SELECT b.n FROM articles b WHERE b.feed_id = ${feed} ORDER BY b.published_at DESC LIMIT 10`

/** SQL for a table with these articles of all feeds. It takes the person. */
export const newest = `newest (n) AS (SELECT b.n FROM subscriptions s CROSS JOIN articles b ON b.n IN (${newestOf('s.feed_id')})
  WHERE s.user_id = ? AND s.deleted = 0)`

/** SQL for the letters that an article takes in a file. */
export const sizeOf = (article: string) => `400 + length(${article}.content)`

interface Part {
  feeds: News['feeds']
  /** Their numbers. */
  articles: number[]
}

/** Which feeds and articles go into which part. A feed is never split, because its first articles say what is old. */
export async function divide({ db, userId }: Context, feeds: News['feeds']): Promise<Part[]> {
  const rows = await db.all<{ n: number; feed: string; size: number }>(
    `SELECT a.n, a.feed_id AS feed, ${sizeOf('a')} AS size FROM subscriptions s
      CROSS JOIN articles a ON a.n IN (${newestOf('s.feed_id')})
      WHERE s.user_id = ? AND s.deleted = 0 AND ${isNoMail('s.feed_id')} ORDER BY a.published_at DESC`,
    [userId],
  )
  // First the newest of each feed, then the second of each, until there is no more room.
  const turns = [...Map.groupBy(rows, ({ feed }) => feed).values()]
    .flatMap((list) => list.map((article, turn) => ({ ...article, turn })))
    .toSorted((a, b) => a.turn - b.turn)
  const chosen = new Map<string, typeof turns>()
  let all = 0
  for (const article of turns) {
    all += article.size
    if (all > most && article.turn > 0) break
    chosen.set(article.feed, [...(chosen.get(article.feed) ?? []), article])
  }
  const parts: Part[] = []
  let part: Part | undefined
  let held = 0
  for (const feed of feeds) {
    const articles = chosen.get(feed.id) ?? []
    const size = articles.reduce((sum, { size }) => sum + size, 0)
    if (!part || (held > 0 && held + size > pieceSize)) {
      part = { feeds: [], articles: [] }
      parts.push(part)
      held = 0
    }
    held += size
    part.feeds.push(feed)
    part.articles.push(...articles.map(({ n }) => n))
  }
  return parts
}
