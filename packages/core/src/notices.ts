import type { Statement } from './db.ts'
import { newId } from './id.ts'

/** held: over the maximum of the day. unsure: the AI had no clear answer. Both are listed, and nobody is told. */
export type NoticeStatus = 'new' | 'seen' | 'held' | 'unsure' | 'asking' | 'rejected'

interface NoticeInput {
  userId: string
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  /** The feeds of the emails that it names, and what it says without them, see `saysOutside`. */
  mails?: string[]
  outside?: string
  articleId?: string
  summaryId?: string
  ruleId?: string
  status: NoticeStatus
  now: number
}

export const noticeStatement = (notice: NoticeInput): Statement => ({
  sql: `INSERT INTO notices (id, user_id, kind, title, body, mails, outside, article_id, summary_id, rule_id, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  params: [
    newId(notice.now),
    notice.userId,
    notice.kind,
    notice.title,
    notice.body,
    notice.mails?.length ? JSON.stringify(notice.mails) : null,
    notice.outside ?? null,
    notice.articleId ?? null,
    notice.summaryId ?? null,
    notice.ruleId ?? null,
    notice.status,
    notice.now,
  ],
})

/**
 * What was in a feed when this person or this device came to it is its past. The device can come later: after a sync,
 * from a backup, or when there was no connection.
 */
export const isNews = 'a.fetched_at > max(s.added_at, ifnull(f.first_at, 0)) + 60000'
