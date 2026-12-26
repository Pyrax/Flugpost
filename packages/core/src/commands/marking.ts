import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { type NoteRow, noteColumns, noteOf } from '../notes.ts'
import { isReachable } from '../readers.ts'
import { sameTextAt } from '../versions.ts'

/** Returns the note, and since when it is a bookmark. */
export async function assertKnown({ db, userId }: Pick<Context, 'db' | 'userId'>, id = '') {
  const known = await first<{ bookmarkedAt: number | null } & NoteRow>(
    db,
    `SELECT m.bookmarked_at AS bookmarkedAt, ${noteColumns} FROM articles a
      LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.id = ? AND ${isReachable}`,
    [userId, id, userId, userId],
  )
  if (!known) throw new UserError('This article is no longer available.', 404)
  return { bookmarkedAt: known.bookmarkedAt, note: noteOf(known) }
}

const mark = command({
  summary:
    'Mark articles as read or unread, or add and remove bookmarks. Removing a single one returns since when it was there, so that it can be undone.',
  effect: 'write',
  input: z
    .object({
      ids: z.array(z.string()).min(1).max(500),
      read: z.boolean().optional(),
      bookmarked: z.boolean().optional(),
      bookmarkedAt: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Since when, in milliseconds, for a bookmark that comes back to its old place'),
    })
    .refine(
      ({ read, bookmarked }) => read !== undefined || bookmarked !== undefined,
      'Set read or bookmarked.',
    ),
  async run({ db, userId, now, emit }, { ids, read, bookmarked, bookmarkedAt }) {
    const time = now()
    const isRead = read !== undefined
    const isKept = bookmarked !== undefined
    if (!isRead && !isKept) return
    const sets: string[] = []
    if (isRead)
      sets.push(
        'read = excluded.read',
        'updated_at = excluded.updated_at',
        `text_at = ${sameTextAt}`,
      )
    if (isKept)
      sets.push(
        'bookmarked_at = excluded.bookmarked_at',
        'bookmark_changed_at = excluded.bookmark_changed_at',
        ...(bookmarked
          ? ['saved_at = excluded.saved_at', 'muted = 0']
          : ['saved_at = CASE WHEN note IS NULL THEN NULL ELSE saved_at END']),
      )
    const saved = bookmarked ? time : null
    const before = ids.length === 1 ? await assertKnown({ db, userId }, ids[0]) : undefined
    await db.batch(
      ids.map((id) => ({
        sql: `INSERT INTO marks (user_id, article_id, read, bookmarked_at, saved_at, updated_at, bookmark_changed_at)
          SELECT ?, id, ?, ?, ?, ?, ? FROM articles a WHERE a.id = ? AND ${isReachable}
          ON CONFLICT (user_id, article_id) DO UPDATE SET ${sets.join(', ')}`,
        params: [
          userId,
          Number(read ?? false),
          saved && Math.min(bookmarkedAt ?? time, time),
          saved,
          isRead ? time : 0,
          isKept ? time : 0,
          id,
          userId,
          userId,
        ],
      })),
    )
    const marks = { ids, ...(isRead && { read }), ...(isKept && { bookmarked }) }
    emit({ type: 'changed', topics: ['articles'], userId, marks })
    if (bookmarked === false && before) return { bookmarkedAt: before.bookmarkedAt ?? undefined }
  },
})

export const markingCommands = {
  'articles.mark': mark,
}
