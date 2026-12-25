import { type Db, first } from '../db.ts'
import { type Style, styleOf } from './rewrite.ts'

/** Everything needed to compare the AI version of an article with the original. */
export interface AiChange {
  title: string | null
  excerpt: string | null
  /** The article rewritten by AI, as Markdown. */
  content: string | null
  originalTitle: string
  originalExcerpt: string
  reason: string | null
  model: string
  prompt: string
  contentModel: string | null
  contentPrompt: string | null
  /** What was asked for. */
  style?: Style
  /** It says the same as the article in another language. */
  isTranslation: boolean
  /** The whole article came after its beginning was translated. */
  lacksRest: boolean
  /** The website has edited the article after its content was written. */
  isOutdated: boolean
  hidden: boolean
  createdAt: number
}

/** What AI made of an article, and whether that may cover only what its feed sent. */
export async function changeOf(
  db: Db,
  userId: string,
  id: string,
): Promise<{ change: Omit<AiChange, 'lacksRest' | 'isOutdated'>; isStart: boolean } | undefined> {
  type Row = Omit<AiChange, 'hidden' | 'style' | 'isTranslation' | 'lacksRest' | 'isOutdated'> & {
    hidden: number
    isStart: number
  }
  const row = await first<Row>(
    db,
    `SELECT t.title, t.excerpt, t.content, a.title AS originalTitle, a.excerpt AS originalExcerpt, t.reason, t.model, t.prompt,
      t.content_model AS contentModel, t.content_prompt AS contentPrompt, t.hidden, t.content_is_start AS isStart, t.created_at AS createdAt
      FROM ai_texts t JOIN articles a ON a.id = t.article_id WHERE t.user_id = ? AND t.article_id = ?`,
    [userId, id],
  )
  if (!row || (row.title === null && row.excerpt === null && row.content === null)) return undefined
  const { isStart, ...rest } = row
  const style = styleOf(row.contentPrompt)
  const change = {
    ...rest,
    hidden: row.hidden === 1,
    style,
    isTranslation: style === 'translate',
  }
  return { change, isStart: isStart === 1 && change.isTranslation }
}
