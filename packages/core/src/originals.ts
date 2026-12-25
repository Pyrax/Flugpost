import type { Db, Statement } from './db.ts'
import { isNoMail } from './mail/privacy.ts'
import type { Snapshot } from './snapshot.ts'

/**
 * Whether someone likes the original title of an article better than the one by an AI. That is a mark like a bookmark,
 * because it can reach a device where no AI has written anything yet. Triggers in schema.ts carry it over to `hidden` of
 * `ai_texts`, which every list asks for, also when the text comes later than the choice.
 */
type Choice = NonNullable<Snapshot['originals']>[number]

export async function readOriginals(db: Db, userId: string, since: number): Promise<Choice[]> {
  const rows = await db.all<{ id: string; original: 0 | 1; at: number }>(
    `SELECT article_id AS id, original, original_changed_at AS at FROM marks
      WHERE user_id = ? AND original_changed_at > 0 AND original_changed_at > ? AND ${isNoMail('article_id')}
      ORDER BY original_changed_at, article_id`,
    [userId, since],
  )
  return rows.map(({ id, original, at }) => [id, original, at])
}

// It is no reading, so the time of that stays empty.
const insert = 'INSERT INTO marks (user_id, article_id, updated_at, original, original_changed_at)'
const update = `ON CONFLICT (user_id, article_id) DO UPDATE SET original = excluded.original,
  original_changed_at = excluded.original_changed_at`
// Of two choices at the same time, all devices take the same.
const updateLater = `${update} WHERE excluded.original_changed_at > marks.original_changed_at
  OR (excluded.original_changed_at = marks.original_changed_at AND excluded.original > marks.original)`

/** What a person chooses is later than any choice before it, see the trigger for its time. */
export const chooseOriginal = (
  userId: string,
  id: string,
  original: boolean,
  now: number,
): Statement => ({
  sql: `${insert} VALUES (?, ?, 0, ?, ?) ${update}`,
  params: [userId, id, Number(original), now],
})

/** Takes over what was chosen elsewhere. */
export const originalStatement = (userId: string, choices: Choice[]): Statement => ({
  sql: `${insert} SELECT ?, value ->> 0, 0, value ->> 1, value ->> 2 FROM json_each(?) WHERE true ${updateLater}`,
  params: [userId, JSON.stringify(choices)],
})

/** The same for articles that come again at another address, see moving.ts. `pairs` is JSON. */
export const movedOriginals = (userId: string, pairs: string, time: number): Statement => ({
  sql: `${insert} SELECT m.user_id, p.value ->> 1, 0, m.original, ? FROM json_each(?) p
    JOIN marks m ON m.user_id = ? AND m.article_id = p.value ->> 0 WHERE m.original_changed_at > 0 ${updateLater}`,
  params: [time, pairs, userId],
})
