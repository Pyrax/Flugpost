import type { Statement } from './db.ts'
import type { ParsedArticle } from './feed/parse.ts'

/**
 * What a visit finds out about an article that is here already, although nobody has edited it: an update of the app may
 * find a better teaser in the same text, and older versions of the app did not keep where people discuss it.
 */
export function additions(
  { id, url, excerpt, discussion }: ParsedArticle & { id: string },
  old: { excerpt: string; discussion: string | null } | undefined,
  isParserNew = false,
): Statement[] {
  if (!old) return []
  const isBetter = isParserNew && excerpt && excerpt !== old.excerpt
  return [
    ...(isBetter
      ? [{ sql: 'UPDATE articles SET excerpt = ? WHERE id = ?', params: [excerpt, id] }]
      : []),
    ...(discussion && !old.discussion
      ? [
          {
            // Of a post on Reddit, the address was that of the discussion.
            sql: 'UPDATE articles SET url = ?, discussion = ? WHERE id = ?',
            params: [url ?? null, discussion, id],
          },
        ]
      : []),
  ]
}
