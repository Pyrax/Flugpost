import { countWords, htmlToText } from '../content/text.ts'
import type { System } from '../context.ts'
import { runAll } from '../db.ts'
import { indexAgainStatement } from '../search.ts'
import { day } from './names.ts'
import { newestOf } from './start.ts'

/** After so many days, a text that was loaded for a browser has long been there. */
const enoughDays = 30

/**
 * Drops the texts that were loaded ahead and that nobody has opened on this device, because they would soon take more
 * room than everything else. Their teasers stay. On a server they stay as well, because others see its files.
 */
export async function forgetAhead({ db, now, host }: System): Promise<void> {
  const old = now() - enoughDays * day
  const rows =
    host.kind === 'server'
      ? []
      : await db.all<{ id: string; content: string }>(
          `SELECT a.id, a.content FROM loaded_ahead h CROSS JOIN articles a ON a.id = h.article_id
            WHERE h.at < ? AND a.full_content IS NOT NULL AND a.edited_at IS NULL AND a.n NOT IN (${newestOf('a.feed_id')})
            AND NOT EXISTS (SELECT 1 FROM marks m WHERE m.article_id = a.id
              AND (m.opened_at IS NOT NULL OR m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)) LIMIT 1000`,
          [old],
        )
  await runAll(db, [
    ...rows.map(({ id, content }) => {
      const text = htmlToText(content)
      return [
        {
          sql: 'UPDATE articles SET full_content = NULL, full_at = NULL, full_outdated = 0, words = ? WHERE id = ?',
          params: [countWords(text), id],
        },
        indexAgainStatement(id, text),
      ]
    }),
    {
      sql: `DELETE FROM loaded_ahead WHERE at < ? AND NOT EXISTS
        (SELECT 1 FROM articles a WHERE a.id = article_id AND a.full_content IS NOT NULL)`,
      params: [old],
    },
  ])
}
