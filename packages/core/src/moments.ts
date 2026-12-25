import type { Context } from './context.ts'
import { newId } from './id.ts'
import { readValue } from './settings.ts'

const key = 'device:moments'
/** More than all devices of a person need in some hours. After a day, each of them tells everything anyway. */
const most = 300

/**
 * A server names the moment of each exchange that brought something, and keeps the latest ones in its database. A device
 * keeps the last one that it was told. When the server does not know that any more, an administrator has put back an
 * older database, in whatever way. What the devices told it since is missing there, so they tell everything again. A
 * number or a time in place of a name would not do: it is soon as high as before, because the other devices go on, and a
 * clock may be corrected.
 */
export async function nextMoment(
  { db, userId, now }: Context,
  last: string | undefined,
  hasNews: boolean,
): Promise<{ moment?: string; isRestored?: boolean }> {
  const known = (await readValue<string[]>(db, userId, key)) ?? []
  const isRestored = (last !== undefined && !known.includes(last)) || undefined
  const newest = known.at(-1)
  if (newest && !hasNews) return { moment: newest, isRestored }
  const time = now()
  const moment = newId(time)
  // In one step, because another device may do the same right now.
  const kept = db.run(
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, json_array(?), ?)
      ON CONFLICT (user_id, key) DO UPDATE SET updated_at = excluded.updated_at, value = json_insert(
        iif(json_array_length(value) < ${most}, value, json_remove(value, '$[0]')), '$[#]', excluded.value ->> 0)`,
    [userId, key, moment, time],
  )
  // Where nothing more can be stored, the device still gets what is new here.
  return kept.then(
    () => ({ moment, isRestored }),
    () => ({ moment: newest, isRestored }),
  )
}
