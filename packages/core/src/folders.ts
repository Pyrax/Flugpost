import type { Db } from './db.ts'

/**
 * Two devices that began with the same feeds have the same folders under different ids. The oldest one of each name
 * takes the feeds and rules of the others, also of one that is gone already and that a late change still names. Every
 * device comes to the same result on its own. A feed or rule only gets a little later by that, so that a change from
 * another device that is still on its way wins.
 */
export async function joinFolders(db: Db, userId: string, now: number): Promise<void> {
  // This device may have given a folder a new name while another one, that did not know of it, joined the folder with
  // its own. The name then counts for what is left.
  await db.run(
    `UPDATE folders SET name = gone.name, name_changed_at = gone.time, updated_at = max(folders.updated_at, gone.time)
      FROM (SELECT name, max(name_changed_at) AS time, options ->> '$.joined' AS joined FROM folders
        WHERE user_id = ? AND deleted = 1 AND joined IS NOT NULL GROUP BY joined) gone
      WHERE folders.user_id = ? AND folders.id = gone.joined AND folders.deleted = 0 AND gone.time > folders.name_changed_at`,
    [userId, userId],
  )
  const folders = await db.all<{ id: string; name: string; options: string; deleted: number }>(
    `SELECT id, name, json_remove(options, '$.joined') AS options, deleted FROM folders f WHERE user_id = ? AND (deleted = 0
      OR EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = f.user_id AND s.folder_id = f.id)
      OR EXISTS (SELECT 1 FROM rules r WHERE r.user_id = f.user_id AND instr(r.spec, json_quote(f.id)) > 0))
      ORDER BY deleted, id`,
    [userId],
  )
  for (const [keep, ...others] of Map.groupBy(folders, ({ name }) =>
    name.trim().toLowerCase(),
  ).values()) {
    if (!keep || keep.deleted) continue
    for (const { id, options, deleted } of others) {
      const [from, to] = [JSON.stringify(id), JSON.stringify(keep.id)]
      await db.batch([
        {
          sql: 'UPDATE subscriptions SET folder_id = ?, folder_changed_at = folder_changed_at + 1 WHERE user_id = ? AND folder_id = ?',
          params: [keep.id, userId, id],
        },
        {
          sql: `UPDATE rules SET spec = replace(spec, ?, ?), updated_at = updated_at + 1
            WHERE user_id = ? AND instr(spec, ?) > 0`,
          params: [from, to, userId, from],
        },
        ...(deleted
          ? []
          : [
              {
                sql: `UPDATE folders SET options = ?, options_changed_at = ?, updated_at = ?
                  WHERE user_id = ? AND id = ? AND options = '{}' AND ? <> '{}'`,
                params: [options, now, now, userId, keep.id, options],
              },
              {
                sql: `UPDATE folders SET deleted = 1, updated_at = ?, options = json_set(options, '$.joined', ?), options_changed_at = ?
                  WHERE user_id = ? AND id = ?`,
                params: [now, keep.id, now, userId, id],
              },
            ]),
      ])
    }
  }
}
