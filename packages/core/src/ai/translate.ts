import type { Article } from '../commands/articles.ts'
import { parseContent } from '../content/nodes.ts'
import { htmlToText, toText } from '../content/text.ts'
import { continueTeaser, isFullText } from '../content/whole.ts'
import type { Context } from '../context.ts'
import { first } from '../db.ts'
import { mayLeave } from '../mail/privacy.ts'
import { readSettings } from '../settings.ts'
import { choicesFor } from './choices.ts'
import { modelFor } from './connections.ts'
import { isForeign } from './language.ts'
import { isTranslation, isWrittenIn } from './rewrite.ts'

/** With less text than this, such as below a film, a model would make something up. */
const leastText = 40

/**
 * Into which language an article is translated when someone opens it, and what else they wish for. Nothing when they do
 * not want that, when they can read it already, when it is a private email, or when another version by AI is there. It
 * does not tell whether a translation that is there covers all of the text as it is now.
 */
export async function translationFor(
  context: Context,
  id: string,
): Promise<{ language: string; wishes: string } | undefined> {
  const { db, userId } = context
  const [{ ai }, row] = await Promise.all([
    readSettings(db, userId),
    first<{
      title: string
      content: string
      lang: string | null
      feed: string | null
      folder: string | null
      prompt: string | null
    }>(
      db,
      `SELECT a.title, substr(CASE WHEN ${isFullText('a')} THEN a.full_content ELSE a.content END, 1, 12000) AS content,
        coalesce(a.lang, f.lang) AS lang, s.options AS feed, d.options AS folder, t.content_prompt AS prompt
        FROM articles a JOIN feeds f ON f.id = a.feed_id
        LEFT JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
        LEFT JOIN folders d ON d.user_id = s.user_id AND d.id = s.folder_id AND d.deleted = 0
        LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id
        WHERE a.id = ? AND ${mayLeave('a', '?')}`,
      [userId, userId, id, userId],
    ),
  ])
  if (!row) return undefined
  const { articles, language, instructions } = choicesFor(
    ai,
    JSON.parse(row.folder ?? '{}').ai,
    JSON.parse(row.feed ?? '{}').ai,
  )
  if (!articles || !language) return undefined
  const isWanted = row.prompt
    ? isTranslation(row.prompt) && isWrittenIn(language, row.prompt)
    : isUnreadable(row, language)
  if (!isWanted) return undefined
  return (await modelFor(context, userId, 'texts')) && { language, wishes: instructions }
}

function isUnreadable(
  { title, content, lang }: { title: string; content: string; lang: string | null },
  language: string,
): boolean {
  const text = htmlToText(content)
  return text.length >= leastText && isForeign(`${title}\n${text}`, lang, language)
}

/**
 * What a feed did not send of a whole article. It often cut off its last paragraph, so that one comes again. Nothing
 * when it is hardly more than a line below the article.
 */
export function restOf({
  teaser,
  content,
  url,
}: Pick<Article, 'teaser' | 'content' | 'url'>): string {
  if (teaser === undefined) return ''
  const { start, rest, isCut } = continueTeaser(
    parseContent(teaser, url),
    parseContent(content, url),
  )
  const text = toText(isCut ? [...start.slice(-1), ...rest] : rest)
  return text.length < leastText ? '' : text
}
