import type { Statement } from '../db.ts'

/**
 * SQL for articles whose title or first words were edited after an AI had read them, for an alias of `ai_texts`. What it
 * wrote about them is gone, and it reads them once more. Whoever wanted the original title keeps it.
 */
export const isForgotten = (t: string) => `(${t}.model = '' AND ${t}.content IS NULL)`

/**
 * The original title and summary take the place of those by an AI, for everyone. What it made of the text stays, and so
 * does a title that was translated together with the text, unless the title itself was edited.
 */
export const forgetStatement = (feedId: string, id: string, isTitle: boolean): Statement => ({
  sql: `UPDATE ai_texts SET title = iif(? OR prompt IS NOT content_prompt, NULL, title), excerpt = NULL, reason = NULL,
    shared = 0, prompt = iif(content IS NULL, '', prompt), model = iif(content IS NULL, '', model)
    WHERE user_id IN (SELECT user_id FROM subscriptions WHERE feed_id = ?) AND article_id = ?`,
  params: [Number(isTitle), feedId, id],
})
