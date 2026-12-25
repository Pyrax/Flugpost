import type { SharedFile } from './clouds/types.ts'
import { inRound } from './connecting.ts'
import type { Context } from './context.ts'
import { askServer, type FilePlace, openFolder, type ServerPlace } from './exchange.ts'
import { hashId, newId } from './id.ts'
import { deviceId, type Place, readStatus } from './places.ts'
import { readValue, saveValue } from './settings.ts'

/**
 * A place where devices meet has one lock for each person. Only the device that holds it lets its AI work by itself, see
 * ai/lock.ts. A server keeps it in its database, and a storage in a small file.
 */
export interface Lock {
  /** The device is still at work. False when another one has the lock by now. */
  renew(): Promise<boolean>
  free(): Promise<unknown>
}

const minute = 60_000
/** A device that says nothing for so long has lost its network or was switched off, and the next one takes its place. */
export const lease = 5 * minute
/** Between two looks at a lock that another device holds. */
const pause = 2 * minute
/** For a place that has no lock, or whose lock could not be reached. */
const rest = 10 * minute

const lockKey = 'device:lock'

/** The lock of this server, for its own AI and those of the devices that sync with it. Only the clock in here counts. */
export async function lockHere({ db, userId, now }: Context, device: string): Promise<boolean> {
  const time = now()
  const rows = await db.all(
    // A later time is from a clock that was ahead for a while.
    `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE
      SET value = excluded.value, updated_at = excluded.updated_at WHERE settings.value IN (excluded.value, 'null')
      OR abs(excluded.updated_at - settings.updated_at) >= ${lease} RETURNING key`,
    [userId, lockKey, JSON.stringify(device), time],
  )
  return rows.length > 0
}

export const freeHere = ({ db, userId }: Context, device: string): Promise<void> =>
  db.run("UPDATE settings SET value = 'null' WHERE user_id = ? AND key = ? AND value = ?", [
    userId,
    lockKey,
    JSON.stringify(device),
  ])

const lookKey = 'device:lock-seen'

/** What this device saw when it last looked at the lock of a place. */
interface Look {
  place?: string
  /** It does not look again before. */
  until: number
  isOff?: boolean
  /** The lock of a storage as another device has written it, and since when it is the same, by the clock of this device. */
  mark?: string
  since?: number
}

/**
 * Undefined when the place has no lock, such as an older server, or cannot be reached. Then everyone works as if there
 * were no others, because a title that is paid for twice is better than none.
 */
export async function takeLock(context: Context, place: Place): Promise<Lock | 'busy' | undefined> {
  const { db, userId, now } = context
  const { error, isReached, signedOut } = (await readStatus(context)) ?? {}
  // The last round said so already.
  if (signedOut || (error && !isReached)) return undefined
  const last = await readValue<Look>(db, userId, lookKey)
  const known = last?.place === place.id ? last : undefined
  // A later time is from a clock that was ahead for a while.
  if (known && known.until > now() && known.until <= now() + rest)
    return known.isOff ? undefined : 'busy'
  const keep = (look: Look) => saveValue(context, lookKey, { ...look, place: place.id })
  try {
    const found = await (place.kind === 'server'
      ? lockAtServer(context, place)
      : lockInFolder(context, place, known))
    if ('free' in found) return found
    await keep({ ...found, until: now() + pause })
    return 'busy'
  } catch {
    await keep({ until: now() + rest, isOff: true })
    return undefined
  }
}

async function lockAtServer(context: Context, place: ServerPlace): Promise<Lock | Seen> {
  const device = await deviceId(context)
  const say = async (isDone: boolean): Promise<boolean> =>
    JSON.parse(await askServer(context, place, 'lock', { device, isDone })).isMine
  return (await say(false)) ? { renew: () => say(false), free: () => say(true) } : {}
}

/** Older versions of Flugpost read every .json file in the folder that begins like their own, so it is none. */
const fileName = 'flugpost.lock'

type Folder = Awaited<ReturnType<typeof openFolder>>
type Seen = Pick<Look, 'mark' | 'since'>

/**
 * No storage tells the time in a way that all of them share, and the clocks of devices can be hours apart. So a device
 * never compares times with another one. It looks at the file twice, and a lock that did not change in between is over.
 */
async function lockInFolder(
  context: Context,
  { id, kind }: FilePlace,
  known: Seen = {},
): Promise<Lock | Seen> {
  const { now } = context
  const device = await deviceId(context)
  // Each text is another one, so that others see that the device is still there.
  const say = (isFree: boolean) => JSON.stringify({ by: device, isFree, beat: newId(now()) })
  const inFolder = <Result>(run: (folder: Folder) => Promise<Result>) =>
    inRound(context, id, async (place) => run(await openFolder(context, place as FilePlace)))

  const mine = say(false)
  let file: SharedFile | undefined
  const answer = await inFolder(async (folder): Promise<Seen | 'sure' | 'maybe'> => {
    file = await findFile(folder)
    return (file && (await heldBy(device, folder, file, known, now()))) ?? claim(folder, mine, file)
  })
  if (typeof answer !== 'string') return answer ?? {}
  if (answer === 'maybe') {
    // Another device may have found it free at the same moment. Then the last one to write has it. In a folder, another
    // program first has to carry the file to the other computer.
    await new Promise((done) => setTimeout(done, kind === 'folder' ? 15_000 : 3000))
    const text = await inFolder(async (folder) => {
      file ??= await findFile(folder)
      return file && folder.read(file)
    })
    if (text !== mine) return {}
  }
  const write = async (isFree: boolean) => {
    await inFolder((folder) => folder.write(fileName, say(isFree), file))
    return true
  }
  return { renew: () => write(false), free: () => write(true) }
}

/** Google Drive lets two files have the same name. Then all devices take the same one. */
const findFile = async (folder: Folder): Promise<SharedFile | undefined> =>
  (await folder.list())
    .filter(({ name }) => name === fileName)
    .sort((a, b) => (a.id < b.id ? -1 : 1))[0]

/** What to remember of a lock that another device holds. Undefined when it is free, or over. */
async function heldBy(
  device: string,
  folder: Folder,
  file: SharedFile,
  known: Seen,
  now: number,
): Promise<Seen | undefined> {
  // It was held then, and still is the same.
  const isKnown = file.version !== undefined && file.version === known.mark
  const text = isKnown ? '' : await folder.read(file)
  if (text === undefined || isOpenTo(device, text)) return undefined
  const mark = file.version ?? hashId(text)
  const since = (mark === known.mark && known.since) || now
  return Math.abs(now - since) >= lease ? undefined : { mark, since }
}

/** The device itself may have been closed while it had the lock. */
function isOpenTo(device: string, text: string): boolean {
  try {
    const { by, isFree } = JSON.parse(text) as { by?: string; isFree?: boolean }
    return by === device || isFree === true
  } catch {
    return false
  }
}

/** Not every storage can say that no other device wrote at the same moment. Nothing is known when one was faster. */
async function claim(
  folder: Folder,
  text: string,
  old?: SharedFile,
): Promise<'sure' | 'maybe' | Seen> {
  const answer = await folder.claim?.(fileName, text, old)
  if (answer === 'sure' || answer === 'maybe') return answer
  // When it is still the same, nobody was faster. This storage has another reason to refuse, and must not keep the AI
  // of all devices from working for good.
  if (answer === 'refused' && (await findFile(folder))?.version !== old?.version) return {}
  await folder.write(fileName, text, old)
  return 'maybe'
}
