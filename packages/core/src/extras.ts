import { z } from 'zod'
import type { Context } from './context.ts'
import { newId } from './id.ts'
import { installedSchema, manifestSchema, type Plugin, pluginsKey } from './plugins.ts'
import { readValue, saveValue } from './settings.ts'
import { inTurn } from './turns.ts'

const { id, name, version, commands, theme } = manifestSchema.shape

/**
 * What the other devices of a person learn of a plugin or a theme, so that they can offer it. Its code, its settings and
 * what it kept stay here. Each device has a list of its own among the settings. Older versions of Flugpost pass it on.
 */
const toldSchema = z.object({
  id,
  name,
  version,
  commands,
  source: installedSchema.shape.source,
  /** Only of a theme. A later version may know layouts that this one does not have. */
  base: theme.unwrap().shape.base.optional(),
})
export type Told = z.infer<typeof toldSchema>

const listKey = (device: string) => `extras:${device}`
const removedKey = 'device:extras-removed'

/** What this device is called among those of the person. `anew` is for one whose database is a copy of another one. */
export const deviceId = (context: Context, anew = false): Promise<string> =>
  inTurn(context, 'device:id', async () => {
    const { db, userId, now } = context
    const known = anew ? undefined : await readValue<string>(db, userId, 'device:id')
    const id = known ?? newId(now())
    if (!known) await saveValue(context, 'device:id', id)
    return id
  })

/**
 * Notes what is installed here, so that the next sync takes it along. Without `plugins`, only a device that has never
 * done so does it. Two devices with copies of one database would otherwise correct each other forever.
 */
export async function tellExtras(context: Context, plugins?: Plugin[]): Promise<void> {
  const { db, userId } = context
  const key = listKey(await deviceId(context))
  const told = await readValue<Told[]>(db, userId, key)
  if (told && !plugins) return
  const here = plugins ?? (await readValue<Plugin[]>(db, userId, pluginsKey)) ?? []
  const list = here.map(({ id, name, version, commands, source, theme }) => ({
    ...{ id, name, version, commands, source },
    base: theme?.base,
  }))
  if (JSON.stringify(list) !== JSON.stringify(told ?? [])) await saveValue(context, key, list)
}

/** Whoever removed something here does not want to be asked about it again, until they install it once more. */
export async function rememberRemoved(context: Context, id: string, isRemoved: boolean) {
  const removed = (await readValue<string[]>(context.db, context.userId, removedKey)) ?? []
  if (removed.includes(id) === isRemoved) return
  const others = removed.filter((other) => other !== id)
  await saveValue(context, removedKey, isRemoved ? [...others, id] : others)
}

/** What the other devices have and this one lacks. The latest list comes first. */
export async function readTold(context: Context, here: Plugin[]): Promise<Told[]> {
  const { db, userId } = context
  const rows = await db.all<{ value: string }>(
    `SELECT value FROM settings WHERE user_id = ? AND key LIKE 'extras:%' AND key <> ? ORDER BY updated_at DESC`,
    [userId, listKey(await deviceId(context))],
  )
  const removed = await readValue<string[]>(db, userId, removedKey)
  const gone = new Set([...here.map(({ id }) => id), ...(removed ?? [])])
  return rows
    .flatMap(({ value }) => z.array(z.unknown()).catch([]).parse(JSON.parse(value)))
    .flatMap((entry) => toldSchema.safeParse(entry).data ?? [])
    .filter(({ id }) => !gone.has(id))
}
