import { clouds, FullError, LimitError, SignedOutError } from './clouds/index.ts'
import type { CloudKind, Tokens } from './clouds/types.ts'
import { type Context, type System, UserError } from './context.ts'
import { isUntrusted, noTrust } from './http.ts'
import { newId } from './id.ts'
import type { Ages } from './leftovers.ts'
import type { Told } from './parts.ts'
import { readValue, saveValue, writeValue } from './settings.ts'
import { inTurn } from './turns.ts'

/** Where devices meet. Each place holds snapshots and needs no other service from Flugpost. */
export type Place = {
  /** Another one each time someone connects. So a slow round notices that it is no longer wanted. */
  id?: string
  /**
   * When this device came there for the first time. Until then, it and the others may have followed the same feeds
   * without knowing of each other, so that nobody there has to know which of them were removed before.
   */
  arrivedAt?: number
} & (
  | { kind: 'server'; url: string; token: string }
  | { kind: 'folder'; folder: string }
  | { kind: 'webdav'; url: string; user: string; password: string }
  | { kind: CloudKind; tokens: Tokens }
)

export interface SyncState {
  kind?: Place['kind']
  /** What to show for the place, never a secret. */
  name?: string
  /** What someone who has to sign in again does not have to type again. */
  url?: string
  user?: string
  at?: number
  error?: string
  /** The person has to sign in again before anything else is synced. */
  signedOut?: boolean
  /** Nothing from this device arrives any more, until the person makes room. */
  isFull?: boolean
  /** A server on Cloudflare has done what it may in a day, and goes on at this time. */
  limitedUntil?: number
}

export type Problem = Pick<SyncState, 'error' | 'signedOut' | 'isFull' | 'limitedUntil'> & {
  /** Who did not let the device in, see `whoAnswers`, and when. */
  refusals?: Record<string, number>
}

export interface Progress extends Problem {
  at: number
  /** Whether the place can be used, although something in the round may have failed. */
  isReached?: boolean
  /** When everything last went to the place, and what the place has seen since. */
  told?: Told
  /**
   * Fingerprints for each file of this device. The first is of what the file holds. The others may be in it as well,
   * because nobody knows how an upload ended that got no answer.
   */
  prints?: Record<string, string[]>
  /** The versions of the files that are in this database already. */
  seen?: Record<string, string>
  /** Since when each of them has not changed, see leftovers.ts. */
  ages?: Ages
  /** How often telling everything has failed, when it did last, and why. That is shown until it works. */
  failed?: { at: number; count: number; problem: Problem }
}

type Status = Omit<Progress, 'told' | 'prints' | 'seen' | 'ages'> & { told?: Pick<Told, 'at'> }

/**
 * Telling everything can be megabytes, and a phone pays for them. So each time it fails, the pause is twice as long.
 * What is new goes to the place meanwhile. Only a place that knows nothing yet does not have to wait for a day.
 */
export const isResting = ({ failed, told }: Pick<Progress, 'failed' | 'told'>, now: number) =>
  failed !== undefined &&
  now >= failed.at &&
  now - failed.at < Math.min(10 * 60_000 * 2 ** (failed.count - 1), (told ? 24 : 1) * 3600_000)

export const placeKey = 'secret:sync'
export const stateKey = 'device:sync'

export const readPlace = (context: Context) =>
  readValue<Place | null>(context.db, context.userId, placeKey)

export const readProgress = (context: Context) =>
  readValue<Progress | null>(context.db, context.userId, stateKey)

/**
 * The same without what the place has seen. For someone who reads a lot, that is a megabyte, and whether a round is due
 * is asked every minute.
 */
export async function readStatus({ db, userId }: Context) {
  const [row] = await db.all<{ value: string }>(
    `SELECT json_remove(value, '$.told.names', '$.told.own', '$.prints', '$.seen', '$.ages') AS value FROM settings
      WHERE user_id = ? AND key = ?`,
    [userId, stateKey],
  )
  return row && (JSON.parse(row.value) as Status | null)
}

/** What this device is called among those of the person. `anew` is for one whose database is a copy of another one. */
export const deviceId = (context: Context, anew = false): Promise<string> =>
  inTurn(context, 'device:id', async () => {
    const { db, userId, now } = context
    const known = anew ? undefined : await readValue<string>(db, userId, 'device:id')
    const id = known ?? newId(now())
    if (!known) await saveValue(context, 'device:id', id)
    return id
  })

const readArrivals = ({ db, userId }: Context) =>
  readValue<Record<string, number>>(db, userId, 'device:arrivals')

/** Someone may only sign in again, or come back to a place where this device was before. */
export async function arrive(context: Context, place: Place): Promise<Place> {
  const [old, arrivals] = [await readPlace(context), await readArrivals(context)]
  const name = accountOf(place)
  const isThere = old && accountOf(old) === name
  return {
    ...place,
    arrivedAt: arrivals?.[name] ?? (isThere ? (old.arrivedAt ?? 0) : context.now()),
  }
}

/** Counts at once. A round that is on its way to the old place gives up. */
export async function writePlace(
  context: Context,
  place: Place | null,
  progress: Progress | null = null,
): Promise<void> {
  const time = context.now()
  const arrivals = place && {
    ...(await readArrivals(context)),
    [accountOf(place)]: place.arrivedAt ?? 0,
  }
  await context.db.batch([
    ...(arrivals ? [writeValue(context.userId, 'device:arrivals', arrivals, time)] : []),
    writeValue(context.userId, placeKey, place && { ...place, id: newId(time) }, time),
    writeValue(context.userId, stateKey, progress, time),
  ])
  context.changed('settings')
}

export const isCurrent = async (context: Context, { id }: Place) => {
  const place = await readPlace(context)
  return Boolean(place) && place?.id === id
}

/** What a round found out is only kept while its place is still the one in use. On Android, two engines may run. */
export const keep = (
  { db, userId, now }: Context,
  { id }: Place,
  key: string,
  value: Place | Progress,
): Promise<void> =>
  db.run(
    `UPDATE settings SET value = ?, updated_at = ? WHERE user_id = ? AND key = ? AND EXISTS (SELECT 1 FROM settings p
      WHERE p.user_id = ? AND p.key = ? AND p.value <> 'null' AND json_extract(p.value, '$.id') IS ?)`,
    [JSON.stringify(value), now(), userId, key, userId, placeKey, id ?? null],
  )

export const nameOf = (place: Place) =>
  place.kind === 'folder'
    ? place.folder
    : 'url' in place
      ? new URL(place.url).host
      : clouds[place.kind].name

/** Only the storages with an address say whose they are. */
const accountOf = (place: Place) =>
  `${place.kind} ${nameOf(place)}${place.kind === 'webdav' ? ` ${place.user}` : ''}`

export async function syncState(context: Context): Promise<SyncState> {
  const [place, progress] = await Promise.all([readPlace(context), readStatus(context)])
  if (!place) return {}
  const { at, error, signedOut, isFull, limitedUntil } = progress ?? {}
  return {
    kind: place.kind,
    name: nameOf(place),
    url: 'url' in place ? place.url : undefined,
    user: 'user' in place ? place.user : undefined,
    at,
    error,
    signedOut,
    isFull,
    limitedUntil,
  }
}

/**
 * Who is at the address of a place, asked without the password. In a strange network, that can be another device or the
 * network itself, and then its no says nothing about the password. Undefined without a clear answer, such as when nobody
 * is there or it is busy.
 */
export async function whoAnswers({ http }: System, place: Place): Promise<string | undefined> {
  if (!('url' in place)) return undefined
  const [method, path, clear] =
    place.kind === 'server'
      ? (['POST', '/api/call/sync.exchange', [401]] as const)
      : (['PROPFIND', '/', [207, 401, 403]] as const)
  const glance = { own: true, onlyStart: true, maxBytes: 1000, timeout: 10_000 }
  try {
    const { status, headers } = await http(place.url.replace(/\/+$/, '') + path, {
      ...glance,
      method,
      headers: { Depth: '0' },
    })
    if (!clear.some((one) => one === status)) return undefined
    const realm = /realm="?([^",]*)/i.exec(headers.get('www-authenticate') ?? '')?.[1] ?? ''
    return `${status} ${realm}`
  } catch {
    return undefined
  }
}

export const problemOf = (place: Place, error: unknown): Problem => ({
  error:
    error instanceof UserError
      ? error.message
      : place.kind === 'folder' && typeof error === 'string'
        ? // The app has put it into words, such as that the disk is full.
          error
        : 'url' in place && isUntrusted(error)
          ? noTrust(new URL(place.url).host)
          : `${place.kind === 'webdav' ? 'The storage' : nameOf(place)} could not be reached.`,
  signedOut: error instanceof SignedOutError || undefined,
  isFull: error instanceof FullError || undefined,
  limitedUntil: error instanceof LimitError ? error.until : undefined,
})
