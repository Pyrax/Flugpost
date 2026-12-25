import type { Statement } from './db.ts'
import { movedOriginals } from './originals.ts'

/** Kept from the first moment in which a feed gets another address until all is done, so that a second try can go on. */
export const replacingKey = 'device:replacing'
export interface Replacing {
  from: string
  to: string
}

/**
 * What a person read, saved and wrote moves from the first article of each pair to the second one, which is the same
 * article at another address. There it adds to what they did with that one already. See `movingNotes` for the notes.
 */
export function movingMarks(userId: string, pairs: string[][], time: number): Statement[] {
  const list = JSON.stringify(pairs)
  return [
    {
      // Without a time, nobody read it: it was only too old to be new when its feed came.
      sql: `INSERT INTO marks (user_id, article_id, read, bookmarked_at, muted, opened_at, seconds, note, saved_at, updated_at,
          bookmark_changed_at) SELECT m.user_id, p.value ->> 1, m.read, m.bookmarked_at, m.muted, m.opened_at,
          m.seconds, m.note, m.saved_at, max(?, m.updated_at + 1), ? * (m.bookmarked_at IS NOT NULL)
          FROM json_each(?) p JOIN marks m ON m.user_id = ? AND m.article_id = p.value ->> 0
          WHERE true ON CONFLICT (user_id, article_id) DO UPDATE SET
          read = excluded.read OR (marks.read AND marks.updated_at > 0),
          bookmarked_at = coalesce(marks.bookmarked_at, excluded.bookmarked_at), note = coalesce(marks.note, excluded.note),
          muted = excluded.muted AND marks.bookmarked_at IS NULL AND marks.note IS NULL,
          opened_at = coalesce(marks.opened_at, excluded.opened_at), seconds = marks.seconds + excluded.seconds,
          saved_at = coalesce(marks.saved_at, excluded.saved_at),
          updated_at = max(excluded.updated_at, marks.updated_at + 1),
          bookmark_changed_at = max(excluded.bookmark_changed_at, marks.bookmark_changed_at + (excluded.bookmarked_at IS NOT NULL))`,
      params: [time, time, list, userId],
    },
    {
      sql: `UPDATE marks SET bookmarked_at = NULL, saved_at = NULL, opened_at = NULL, seconds = 0, updated_at = ?,
          bookmark_changed_at = iif(bookmarked_at IS NULL, bookmark_changed_at, ?)
          WHERE user_id = ? AND article_id IN (SELECT value ->> 0 FROM json_each(?))`,
      params: [time, time, userId, list],
    },
    movedOriginals(userId, list, time),
    // Folders and services have it already.
    {
      sql: `UPDATE OR IGNORE deliveries SET item_id = p.value ->> 1 FROM json_each(?) p
          WHERE user_id = ? AND item_id = p.value ->> 0`,
      params: [list, userId],
    },
  ]
}
