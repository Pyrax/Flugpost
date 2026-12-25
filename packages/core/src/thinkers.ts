import { modelFor } from './ai/connections.ts'
import type { Context } from './context.ts'
import { deviceId } from './places.ts'
import { readValue, saveValue } from './settings.ts'

/**
 * Two devices with an AI would pay for the same titles, so they take turns, see ai/lock.ts. That costs some requests,
 * which nobody needs who has only one of them. So every device with an AI says so in what it syncs. Without word of
 * another one, no device asks for its turn. Older versions of Flugpost say nothing, and work as they always did.
 */
const key = 'device:thinkers'

/** The other devices, and when this one last heard of each, by its own clock. */
type Thinkers = Record<string, number>

const hour = 3600_000
/** Whoever has an AI at work tells something new every day. The files of a device that is gone stay for years. */
const patience = 48 * hour

async function readThinkers({ db, userId, now }: Context): Promise<Thinkers> {
  const all = (await readValue<Thinkers>(db, userId, key)) ?? {}
  return Object.fromEntries(
    Object.entries(all).filter(([, time]) => Math.abs(now() - time) < patience),
  )
}

/** What this device says in all that it sends. */
export async function ownThinker(context: Context): Promise<string | undefined> {
  const { userId } = context
  const model =
    (await modelFor(context, userId, 'texts')) ?? (await modelFor(context, userId, 'chat'))
  return model && deviceId(context)
}

export async function noteThinker(context: Context, id: string | undefined): Promise<void> {
  if (!id || id === (await deviceId(context))) return
  const known = await readThinkers(context)
  const time = context.now()
  // It says so every five minutes, and a server at Cloudflare may only write so much in a day.
  if (Math.abs(time - (known[id] ?? 0)) >= hour)
    await saveValue(context, key, { ...known, [id]: time })
}

/** Whether another device has an AI at work as well. */
export const hasOthers = async (context: Context): Promise<boolean> =>
  Object.keys(await readThinkers(context)).length > 0

/** What a server answers to a device with an AI: one more that has one. That can be the server itself. */
export async function otherThinker(
  context: Context,
  asking: string | undefined,
): Promise<string | undefined> {
  if (!asking) return undefined
  const others = Object.keys(await readThinkers(context)).filter((id) => id !== asking)
  return others[0] ?? ownThinker(context)
}
