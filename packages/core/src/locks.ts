import type { SharedFile } from './clouds/types.ts'
import { inRound } from './connecting.ts'
import type { Context } from './context.ts'
import { type FilePlace, openFolder } from './exchange.ts'
import { hashId, newId } from './id.ts'
import { deviceId, type Place, readStatus } from './places.ts'
import { askServer, type ServerPlace } from './server.ts'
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
/** Between two times that a device asks a place for its lock. */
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
  /** The lock of a storage as another device has written it, and since when it says the same, by the clock of this one. */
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
    const isMine = 'free' in found
    // Its own next turn also comes later. Otherwise news that trickle in would cost some requests every minute.
    await keep({ ...(!isMine && found), until: now() + pause })
    return isMine ? found : 'busy'
  } catch {
    await keep({ until: now() + rest, isOff: true })
    return undefined
  }
}

async function lockAtServer(context: Context, place: ServerPlace): Promise<Lock | Seen> {
  const device = await deviceId(context)
  const say = async (isDone: boolean): Promise<boolean> =>
    JSON.parse(await askServer(context, place, 'sync.lock', { device, isDone })).isMine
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

  let file: SharedFile | undefined
  const answer = await inFolder(async (folder): Promise<Seen | 'sure' | 'maybe'> => {
    const found = await readLock(folder)
    file = found.file
    return heldBy(device, found.text, known, now()) ?? claim(folder, say(false), found)
  })
  if (typeof answer !== 'string') return answer ?? {}
  if (answer === 'maybe') {
    // Another device may have found it free at the same moment. Then the last one to write has it. In a folder, another
    // program first has to carry the file to the other computer.
    await new Promise((done) => setTimeout(done, kind === 'folder' ? 15_000 : 3000))
    const last = await inFolder((folder) => readLock(folder, file))
    file = last?.file
    // Some storages still show an older text for a while. This one is good as long as it is from no other device.
    if (parsed(last?.text).by !== device) return {}
  }
  const write = async (isFree: boolean) => {
    const asked = now()
    const isWritten = await inFolder(async (folder) => {
      // It waits for a round of sync, and after a long one, another device may have the lock.
      if (now() - asked >= pause) return false
      await folder.write(fileName, say(isFree), file)
      return true
    })
    return Boolean(isWritten)
  }
  return { renew: () => write(false), free: () => write(true) }
}

interface Found {
  file?: SharedFile
  text?: string
}

/** Google Drive lets two files have the same name. Then all devices take the same one. */
async function readLock(folder: Folder, known?: SharedFile): Promise<Found> {
  const [first] = (known ? [known] : await folder.list())
    .filter(({ name }) => name === fileName)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
  return { file: first, text: first && (await folder.read(first)) }
}

function parsed(text = ''): { by?: string; isFree?: boolean } {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

/**
 * What to remember of a lock that another device holds. Undefined when it is free, or over. The device itself may have
 * been closed while it had the lock.
 */
function heldBy(
  device: string,
  text: string | undefined,
  known: Seen,
  now: number,
): Seen | undefined {
  const { by, isFree } = parsed(text)
  if (text === undefined || by === device || isFree === true) return undefined
  // Not the version of the file, because some storages name another one each time.
  const mark = hashId(text)
  const since = (mark === known.mark && known.since) || now
  return Math.abs(now - since) >= lease ? undefined : { mark, since }
}

/** Not every storage can say that no other device wrote at the same moment. Nothing is known when one was faster. */
async function claim(
  folder: Folder,
  mine: string,
  { file, text }: Found,
): Promise<'sure' | 'maybe' | Seen> {
  const answer = await folder.claim?.(fileName, mine, file)
  if (answer === 'sure' || answer === 'maybe') return answer
  // When it still says the same, nobody was faster. This storage has another reason to refuse, and must not keep the AI
  // of all devices from working for good.
  if (answer === 'refused' && (await readLock(folder)).text !== text) return {}
  await folder.write(fileName, mine, file)
  return 'maybe'
}
