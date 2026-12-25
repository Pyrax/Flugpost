import type { Statement } from '../db.ts'

const day = 86_400_000

/**
 * SQL for articles whose title or first words were edited after an AI had read them, for an alias of `ai_texts`. What it
 * wrote about them is gone, and it reads them once more. Whoever wanted the original title keeps it.
 */
export const isForgotten = (t: string) => `(${t}.model = '' AND ${t}.content IS NULL)`

/** Of an article that changes all day long, an AI writes no more titles after this many edits. */
const mostEdits = 5

/** SQL for that. Some outlets try out two titles in turn, so a text that keeps coming back ends it as well. */
export const isSettling = `(SELECT count(*) + ${mostEdits} * count(v.back_at) FROM versions v
  WHERE v.article_id = a.id AND v.user_id = '') <= ${mostEdits}`

/**
 * SQL for an article `a` with the marks `m` of a person, for which an AI still writes a title and a summary. Nobody pays
 * for what was read, or for old ones.
 */
export const isAwaited = `(ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0 AND a.fetched_at > ? AND a.published_at > ?)`
export const awaitedSince = (now: number) => [now - 2 * day, now - 3 * day]

/**
 * The original title and summary take the place of those by an AI, for everyone. What it made of the text stays, and so
 * does a title that was translated together with the text, unless the title itself was edited. When only the text was,
 * whoever has read or kept the article does not lose the words in their language, because nothing would write them again.
 */
export function forgetStatements(
  feedId: string,
  id: string,
  isTitle: boolean,
  now: number,
): Statement[] {
  const isTheirs =
    'user_id IN (SELECT user_id FROM subscriptions WHERE feed_id = ?) AND article_id = ?'
  return [
    // Nobody else gets them any more.
    { sql: `UPDATE ai_texts SET shared = 0 WHERE ${isTheirs}`, params: [feedId, id] },
    {
      sql: `UPDATE ai_texts SET title = iif(? OR prompt IS NOT content_prompt, NULL, title), excerpt = NULL, reason = NULL,
        prompt = iif(content IS NULL, '', prompt), model = iif(content IS NULL, '', model)
        WHERE ${isTheirs} AND (? OR hidden = 1 OR EXISTS (SELECT 1 FROM articles a LEFT JOIN marks m
          ON m.user_id = ai_texts.user_id AND m.article_id = a.id
          WHERE a.id = ai_texts.article_id AND ${isAwaited} AND ${isSettling}))`,
      params: [Number(isTitle), feedId, id, Number(isTitle), ...awaitedSince(now)],
    },
  ]
}
