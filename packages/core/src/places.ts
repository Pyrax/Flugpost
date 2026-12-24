import { clouds, FullError, SignedOutError } from './clouds/index.ts'
import type { CloudKind, Tokens } from './clouds/types.ts'
import { type Context, UserError } from './context.ts'
import type { Db } from './db.ts'
import { isUntrusted, noTrust } from './http.ts'
import { newId } from './id.ts'
import type { Told } from './parts.ts'
import { readValue, writeValue } from './settings.ts'

/** Where devices meet. Each place holds snapshots and needs no other service from Flugpost. */
export type Place = {
  /** Another one each time someone connects. So a slow round notices that it is no longer wanted. */
  id?: string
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
}

export type Problem = Pick<SyncState, 'error' | 'signedOut' | 'isFull'>

export interface Progress extends Problem {
  at: number
  /** When everything last went to the place, and what the place has seen since. */
  told?: Told
  /**
   * Fingerprints for each file of this device. The first is of what the file holds. The others may be in it as well,
   * because nobody knows how an upload ended that got no answer.
   */
  prints?: Record<string, string[]>
  /** The versions of the files that are in this database already. */
  seen?: Record<string, string>
}

export const placeKey = 'secret:sync'
export const stateKey = 'device:sync'

const lines = new WeakMap<Db, Map<string, Promise<unknown>>>()

/** Work of the same name happens one after the other for each person. */
export function inTurn<Result>(
  { db, userId }: Context,
  name: string,
  run: () => Promise<Result>,
): Promise<Result> {
  const line = lines.get(db) ?? new Map<string, Promise<unknown>>()
  lines.set(db, line)
  const key = `${name} ${userId}`
  const result = (line.get(key) ?? Promise.resolve()).then(run, run)
  line.set(key, result)
  const leave = () => {
    if (line.get(key) === result) line.delete(key)
  }
  result.then(leave, leave)
  return result
}

export const readPlace = (context: Context) =>
  readValue<Place | null>(context.db, context.userId, placeKey)

export const readProgress = (context: Context) =>
  readValue<Progress | null>(context.db, context.userId, stateKey)

/** Counts at once. A round that is on its way to the old place gives up. */
export async function writePlace(
  context: Context,
  place: Place | null,
  progress: Progress | null = null,
): Promise<void> {
  const time = context.now()
  await context.db.batch([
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

export async function syncState(context: Context): Promise<SyncState> {
  const [place, progress] = await Promise.all([readPlace(context), readProgress(context)])
  if (!place) return {}
  const { at, error, signedOut, isFull } = progress ?? {}
  return {
    kind: place.kind,
    name: nameOf(place),
    url: 'url' in place ? place.url : undefined,
    user: 'user' in place ? place.user : undefined,
    at,
    error,
    signedOut,
    isFull,
  }
}

export const problemOf = (place: Place, error: unknown): Problem => ({
  error:
    error instanceof UserError
      ? error.message
      : 'url' in place && isUntrusted(error)
        ? noTrust(new URL(place.url).host)
        : `${place.kind === 'webdav' ? 'The storage' : nameOf(place)} could not be reached.`,
  signedOut: error instanceof SignedOutError || undefined,
  isFull: error instanceof FullError || undefined,
})
