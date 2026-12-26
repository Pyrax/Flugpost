import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { chunk, first, type Put, parameters, runAll, type Statement } from '../db.ts'
import { newId } from '../id.ts'
import { applyMutes } from '../muting.ts'
import { aiChoices } from '../settings.ts'
import { inTurn } from '../turns.ts'

export interface Folder {
  id: string
  name: string
  unread: number
  options: FolderOptions
}

/** What can be chosen for a feed and for a folder. */
export const shared = z.object({
  notify: z.boolean().optional().describe('False leaves this feed or folder out of notifications'),
  ai: aiChoices
    .optional()
    .describe('What AI does here. Leave a value out to use the general setting.'),
})

export const folderOptions = shared.extend({
  // Not only "home": with that, older versions noted whether a folder had a section of its own there.
  onHome: z
    .boolean()
    .optional()
    .describe(
      'False keeps the articles of this folder off the front page. All lists still have them',
    ),
})
type FolderOptions = z.infer<typeof folderOptions>

/** Of a feed or a folder. */
export const changeOptions = (options: object, time: number, put: Put) =>
  `options = json_patch(options, ${put(JSON.stringify(options))}), options_changed_at = ${put(time)}`

/** Two folders that differ only in this way would be a mistake. */
export const isSameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()

const allFolders = ({ db, userId }: Context) =>
  db.all<{ id: string; name: string }>(
    'SELECT id, name FROM folders WHERE user_id = ? AND deleted = 0 ORDER BY position',
    [userId],
  )

const findFolder = async (context: Context, name: string) =>
  (await allFolders(context)).find((folder) => isSameName(folder.name, name))

/**
 * The folders with these names, by the names in lower case. Those that are missing are made, in one go because the list
 * of another reader can have thousands.
 */
export const foldersNamed = (context: Context, names: string[]): Promise<Map<string, string>> =>
  // Two imports at the same time would both make them.
  inTurn(context, 'folders', async () => {
    const { db, userId, now } = context
    const time = now()
    // The first one of a name counts.
    const known = (await allFolders(context)).toReversed()
    const ids = new Map(known.map(({ id, name }) => [name.toLowerCase(), id]))
    const made: { id: string; name: string }[] = []
    for (const name of names) {
      const key = name.toLowerCase()
      if (ids.has(key)) continue
      const id = newId(time)
      ids.set(key, id)
      made.push({ id, name })
    }
    await runAll(
      db,
      chunk(made, 250).map((some) => ({
        sql: `INSERT INTO folders (id, user_id, name, position, updated_at) SELECT value ->> 'id', ?, value ->> 'name',
          (SELECT ifnull(max(position), 0) FROM folders WHERE user_id = ?) + 1 + key, ? FROM json_each(?)`,
        params: [userId, userId, time, JSON.stringify(some)],
      })),
    )
    // They are there from now on, also when what comes next fails.
    if (made.length > 0) context.changed('feeds')
    return ids
  })

/** The folder with this name, which is made if there is none yet. */
export async function folderNamed(context: Context, name: string): Promise<string> {
  return (await foldersNamed(context, [name])).get(name.toLowerCase()) as string
}

const nameIsTaken = 'You already have a folder with this name.'

const addFolder = command({
  summary: 'Create an empty folder for feeds',
  effect: 'write',
  input: z.object({ name: z.string().trim().min(1, 'Enter a name.').max(80) }),
  async run(context, { name }) {
    if (await findFolder(context, name)) throw new UserError(nameIsTaken)
    return { id: await folderNamed(context, name) }
  },
})

const updateFolder = command({
  summary: 'Rename a folder or change its options, such as the instructions for the AI',
  effect: 'write',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Enter a name.').max(80).optional(),
    options: folderOptions.optional(),
  }),
  async run(context, { id, name, options }) {
    const { db, userId, now, changed } = context
    const same = name && (await findFolder(context, name))
    if (same && same.id !== id) throw new UserError(nameIsTaken)
    const time = now()
    const { params, put } = parameters()
    const sets = [
      name !== undefined && `name = ${put(name)}, name_changed_at = ${put(time)}`,
      options !== undefined && changeOptions(options, time, put),
    ].filter(Boolean)
    if (sets.length === 0) return
    await db.run(
      `UPDATE folders SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ? AND id = ?`,
      [...params, time, userId, id],
    )
    changed('feeds')
    if (options?.onHome !== undefined) changed('lists')
  },
})

const sortFolders = command({
  summary: 'Change the order of the folders',
  effect: 'write',
  input: z.object({ ids: z.array(z.string()).max(500) }),
  async run({ db, userId, now, changed }, { ids }) {
    const statements: Statement[] = ids.map((id, index) => ({
      sql: 'UPDATE folders SET position = ?, position_changed_at = ? WHERE user_id = ? AND id = ?',
      params: [index, now(), userId, id],
    }))
    await runAll(db, statements)
    changed('feeds')
  },
})

const removeFolder = command({
  summary: 'Delete a folder. Its feeds are kept, and their ids are the answer.',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId, now, changed } = context
    const inside = await db.all<{ id: string }>(
      'SELECT feed_id AS id FROM subscriptions WHERE user_id = ? AND folder_id = ?',
      [userId, id],
    )
    await db.batch([
      {
        sql: 'UPDATE folders SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?',
        params: [now(), userId, id],
      },
      {
        // Only a little later, because nobody chose anything for these feeds. What another device did with them wins.
        sql: 'UPDATE subscriptions SET folder_id = NULL, folder_changed_at = folder_changed_at + 1 WHERE user_id = ? AND folder_id = ?',
        params: [userId, id],
      },
    ])
    await applyMutes(context)
    changed('feeds', 'lists')
    return { feeds: inside.map(({ id }) => id) }
  },
})

const restoreFolder = command({
  summary: 'Bring back a folder that was deleted, with its options and these feeds',
  effect: 'write',
  input: z.object({ id: z.string(), feeds: z.array(z.string()).max(5000).default([]) }),
  async run(context, { id, feeds }) {
    const { db, userId, now, changed } = context
    const old = await first<{ name: string }>(
      db,
      'SELECT name FROM folders WHERE user_id = ? AND id = ? AND deleted = 1',
      [userId, id],
    )
    if (!old) return
    if (await findFolder(context, old.name)) throw new UserError(nameIsTaken)
    await db.batch([
      {
        sql: 'UPDATE folders SET deleted = 0, updated_at = max(?, updated_at + 1) WHERE user_id = ? AND id = ?',
        params: [now(), userId, id],
      },
      {
        // One that somebody has put into another folder since then stays there.
        sql: `UPDATE subscriptions SET folder_id = ?, folder_changed_at = folder_changed_at + 1
          WHERE user_id = ? AND folder_id IS NULL AND feed_id IN (SELECT value FROM json_each(?))`,
        params: [id, userId, JSON.stringify(feeds)],
      },
    ])
    await applyMutes(context)
    changed('feeds', 'lists')
  },
})

export const folderCommands = {
  'folders.add': addFolder,
  'folders.update': updateFolder,
  'folders.sort': sortFolders,
  'folders.remove': removeFolder,
  'folders.restore': restoreFolder,
}
