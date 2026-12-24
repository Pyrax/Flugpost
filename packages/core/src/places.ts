import { pairPrefix } from './accounts.ts'
import { checkArrival } from './address.ts'
import { clouds, FullError, openCloud, registrationOf, SignedOutError } from './clouds/index.ts'
import {
  type CloudKind,
  type Invitation,
  type SharedFile,
  type SharedFolder,
  type Tokens,
  wholeFile,
} from './clouds/types.ts'
import { webdavFolder } from './clouds/webdav.ts'
import { type Context, UserError } from './context.ts'
import { type Db, first } from './db.ts'
import { hashId, newId } from './id.ts'
import { applyMutes } from './muting.ts'
import { markOldRead } from './refresh.ts'
import { readValue, saveValue, writeValue } from './settings.ts'
import { checkSnapshot, type Snapshot, takeSnapshot } from './snapshot.ts'
import { mergeSnapshot } from './sync.ts'
import { printOfAll } from './versions.ts'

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

export type Server = Extract<Place, { kind: 'server' }>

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

type Problem = Pick<SyncState, 'error' | 'signedOut' | 'isFull'>

interface Progress extends Problem {
  at: number
  /** Fingerprint of what the file of this device holds, so that nothing is sent twice. For a server, of the versions. */
  sent?: string
  /** Fingerprint of what may be in it, when nobody knows how an upload ended. */
  tried?: string
  /** The versions of the files that are in this database already. For a server, a fingerprint of its versions. */
  seen?: Record<string, string>
}

const placeKey = 'secret:sync'
const stateKey = 'device:sync'
const openKey = 'secret:sync-open'

const lines = new WeakMap<Db, Map<string, Promise<unknown>>>()

/** Work of the same name happens one after the other for each person. */
function inTurn<Result>(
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

const readPlace = (context: Context) =>
  readValue<Place | null>(context.db, context.userId, placeKey)

const readProgress = (context: Context) =>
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

/** The server that this device syncs with, unless it syncs elsewhere or not at all. */
export async function serverOf(context: Context): Promise<Server | undefined> {
  const place = await readPlace(context)
  return place?.kind === 'server' ? place : undefined
}

const isCurrent = async (context: Context, { id }: Place) => {
  const place = await readPlace(context)
  return Boolean(place) && place?.id === id
}

/** What a round found out is only kept while its place is still the one in use. On Android, two engines may run. */
const keep = (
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

const nameOf = (place: Place) =>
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

/** The new place counts as soon as a first round worked there. Until then the old one stays. */
export async function connect(context: Context, place: Place): Promise<SyncState> {
  const progress = await round(context, place, null, async () => true)
  if (progress.error) throw new (progress.signedOut ? SignedOutError : UserError)(progress.error)
  await writePlace(context, place, progress)
  return syncState(context)
}

export async function syncNow(context: Context): Promise<SyncState> {
  const id = (await readPlace(context))?.id
  await inTurn(context, `round ${id}`, async () => {
    // The round before may have brought new tokens, or the person chose another place.
    const place = await readPlace(context)
    if (!place || place.id !== id) return
    const before = await readProgress(context)
    const progress = await round(context, place, before, () => isCurrent(context, place))
    await keep(context, place, stateKey, progress)
    context.changed('settings')
  })
  return syncState(context)
}

const problemOf = (place: Place, error: unknown): Problem => ({
  error:
    error instanceof UserError
      ? error.message
      : `${place.kind === 'webdav' ? 'The storage' : nameOf(place)} could not be reached.`,
  signedOut: error instanceof SignedOutError || undefined,
  isFull: error instanceof FullError || undefined,
})

/** What went wrong is a part of the result, because the rest of the round still counts. */
async function round(
  context: Context,
  place: Place,
  before: Progress | null | undefined,
  isWanted: () => Promise<boolean>,
): Promise<Progress> {
  try {
    return { at: context.now(), ...(await exchange(context, place, before, isWanted)) }
  } catch (error) {
    const { sent, tried, seen } = before ?? {}
    return { at: context.now(), sent, tried, seen, ...problemOf(place, error) }
  }
}

/** The last code and its key, until a first round has worked. The network may fail in between. */
const paired = new WeakMap<Db, { code: string; key: string }>()

/** Connects with the key of a server, or with a code that a phone scanned. That works once, and brings the key. */
export async function connectServer(
  context: Context,
  { url, token }: { url: string; token: string },
): Promise<SyncState> {
  const { db } = context
  const known = paired.get(db)
  const key = known?.code === token ? known.key : await keyFor(context, { url, token })
  if (key !== token) paired.set(db, { code: token, key })
  try {
    const state = await connect(context, { kind: 'server', url, token: key })
    paired.delete(db)
    return state
  } catch (error) {
    if (error instanceof SignedOutError) paired.delete(db)
    throw error
  }
}

async function keyFor(
  context: Context,
  { url, token }: { url: string; token: string },
): Promise<string> {
  if (!token.startsWith(pairPrefix)) return token
  const device = context.host.kind === 'phone' ? 'Phone' : 'Computer'
  const response = await context
    .http(`${url.replace(/\/+$/, '')}/api/pair`, {
      method: 'POST',
      own: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, name: device }),
    })
    .catch(() => {
      throw new UserError(
        `${new URL(url).host} could not be reached. Is this ${device.toLowerCase()} in the same network?`,
      )
    })
  if (response.status === 403)
    throw new UserError('This code was used already or is too old. Make a new one on the server.')
  const { key } = (response.ok ? JSON.parse(response.text) : {}) as { key?: string }
  if (!key) throw new UserError(`The server answered with error ${response.status}.`)
  return key
}

const minute = 60_000

export async function syncIfDue(context: Context): Promise<void> {
  // Whoever said yes and then closed the screen with the code is waiting for this.
  const open = await readOpen(context)
  if (open?.code && context.now() < open.until)
    await finishCloud(context, open.kind, undefined, true).catch(() => {})
  if (!(await readPlace(context))) return
  const { at = 0, signedOut } = (await readProgress(context)) ?? {}
  // A wrong password that is sent again and again gets the account locked. But some storages refuse by mistake.
  const every = signedOut ? 24 * 60 * minute : 5 * minute
  // A time that lies ahead is from a clock that was wrong for a moment.
  if (Math.abs(context.now() - at) >= every) await syncNow(context)
}

/** Gives what is new here and takes what is new elsewhere. Returns what the next time has to know. */
async function exchange(
  context: Context,
  place: Place,
  before: Progress | null | undefined,
  isWanted: () => Promise<boolean>,
): Promise<Omit<Progress, 'at'>> {
  if (place.kind === 'server') return exchangeWithServer(context, place, before, isWanted)
  const folder = await openFolder(context, place)
  const files = (await folder.list()).filter(({ name }) =>
    /^flugpost(-[a-z0-9]+)?\.json$/.test(name),
  )
  let ownName = await fileName(context)
  let own = files.find(({ name }) => name === ownName)
  let { sent } = before ?? {}
  const seen: Record<string, string> = {}
  let problem: unknown
  // Trouble with the file of one device must not keep this one from sending its own.
  const attempt = (step: () => Promise<void>) =>
    step().catch((error: unknown) => {
      problem ??= error
    })
  const found: { file: SharedFile; data: { savedAt?: number } }[] = []
  for (const file of files) {
    if (file.version && before?.seen?.[file.id] === file.version) {
      seen[file.id] = file.version
      continue
    }
    await attempt(async () => {
      const text = await folder.read(file)
      const data = text === undefined ? undefined : read(text)
      // Otherwise it is gone, or another device is still writing it.
      if (data) found.push({ file, data })
    })
    if (!(await isWanted())) return {}
  }
  // The latest one first, so that a new device never takes the word of one that nobody uses any more.
  found.sort((a, b) => (b.data.savedAt ?? 0) - (a.data.savedAt ?? 0))
  for (const { file, data } of found)
    await attempt(async () => {
      const print = file === own ? printOf(data) : undefined
      if (print && (print === sent || print === before?.tried)) sent = print
      else {
        await bringIn(context, check(data))
        // This database is a copy of another one, or an old one that came back. From now on, it has a file of its own.
        if (file === own && sent) {
          ownName = await fileName(context, true)
          own = undefined
        }
      }
      if (file.version) seen[file.id] = file.version
    })

  const snapshot = await takeSnapshot(context.db, context.userId, context.now())
  const print = printOf(snapshot)
  if (print !== sent || !own) {
    if (!(await isWanted())) return {}
    await keep(context, place, stateKey, { at: context.now(), sent, tried: print, seen })
    try {
      await folder.write(ownName, JSON.stringify(snapshot), own)
      sent = print
      const now = (await folder.list()).find(({ name }) => name === ownName)
      if (now?.version) seen[now.id] = now.version
    } catch (error) {
      problem = error
    }
  }
  return {
    sent,
    tried: sent === print ? undefined : print,
    seen,
    ...(problem ? problemOf(place, problem) : {}),
  }
}

/** The server puts everything together. The versions are by far the largest part, and travel only when they changed. */
async function exchangeWithServer(
  context: Context,
  place: Server,
  before: Progress | null | undefined,
  isWanted: () => Promise<boolean>,
): Promise<Omit<Progress, 'at'>> {
  const own = await takeSnapshot(context.db, context.userId, context.now())
  const sent = printOfAll(own.versions ?? [])
  const data = sent === before?.sent ? { ...own, versions: undefined } : own
  const known = before?.seen?.versions ?? ''
  // Gives the server everything of this device. The answer is everything of both.
  const text = await askServer(context, place, 'sync.exchange', { data, known })
  if (!(await isWanted())) return {}
  const all = check(read(text))
  await bringIn(context, all)
  return { sent, seen: { versions: all.versions ? printOfAll(all.versions) : known } }
}

/** Runs a command on a server. */
export async function askServer(
  { http }: Context,
  { url, token }: Server,
  name: string,
  input: unknown,
  timeout: number = wholeFile.timeout,
): Promise<string> {
  const response = await http(`${url.replace(/\/+$/, '')}/api/call/${name}`, {
    method: 'POST',
    own: true,
    ...wholeFile,
    timeout,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  })
  checkArrival(url, response)
  if (response.status === 401)
    throw new SignedOutError('The server does not accept the key of this device.')
  if (!response.ok) throw new UserError(`The server answered with error ${response.status}.`)
  return response.text
}

/** The folder where the devices meet, wherever it is. */
async function openFolder(context: Context, place: Exclude<Place, Server>): Promise<SharedFolder> {
  if (place.kind === 'folder') return localFolder(context, place)
  if (place.kind === 'webdav') return webdavFolder(context, place)
  return openCloud(context, place.kind, place.tokens, (tokens) =>
    keep(context, place, placeKey, { ...place, tokens }),
  )
}

/** What a snapshot holds, whenever it was taken. */
const printOf = (snapshot: object) => hashId(JSON.stringify({ ...snapshot, savedAt: 0 }))

/** The file of this device. `anew` gives the device another one. */
async function fileName(context: Context, anew = false): Promise<string> {
  let id = anew ? undefined : await readValue<string>(context.db, context.userId, 'device:id')
  if (!id) {
    id = newId(context.now())
    await saveValue(context, 'device:id', id)
  }
  return `flugpost-${id}.json`
}

/** Takes over what changed elsewhere. New mute rules then also count for the articles that are here. */
export async function bringIn(
  context: Context,
  snapshot: Snapshot,
  restores = false,
): Promise<void> {
  const { db, userId, changed } = context
  const visited = async () =>
    (
      await db.all<{ id: string }>(
        `SELECT s.feed_id AS id FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
          WHERE s.user_id = ? AND s.deleted = 0 AND f.fetched_at IS NOT NULL`,
        [userId],
      )
    ).map(({ id }) => id)
  const rules = () =>
    first<{ state: string }>(
      db,
      "SELECT count(*) || ' ' || total(updated_at) AS state FROM rules WHERE user_id = ?",
      [userId],
    )
  const before = await rules()
  const known = new Set(await visited())
  if (!(await mergeSnapshot(context, snapshot, restores))) return
  // Someone else on this server follows the feed for long, so its first visit is over.
  for (const id of await visited()) if (!known.has(id)) await markOldRead(context, id, userId)
  const after = await rules()
  if (before?.state !== after?.state) await applyMutes(context)
  changed('feeds', 'articles', 'settings', 'rules', 'summaries')
}

/** Undefined when the text is not complete. */
function read(text: string): { savedAt?: number } | undefined {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const check = (data: unknown) =>
  checkSnapshot(data, 'The synced data comes from a newer version of Flugpost. Update this device.')

/** Any program may carry the files on, such as Syncthing or the one of a cloud storage. */
function localFolder(
  { host: { files } }: Context,
  { folder }: Extract<Place, { kind: 'folder' }>,
): SharedFolder {
  if (!files) throw new UserError('This device cannot sync with a folder.')
  return {
    list: async () => (await files.list(folder)).map((name) => ({ id: name, name })),
    read: ({ name }) => files.read(folder, name),
    write: (name, text) => files.write(folder, name, text),
  }
}

/** A sign-in that is not finished yet. */
type Open = Invitation & { kind: CloudKind }

const readOpen = ({ db, userId }: Context) => readValue<Open | null>(db, userId, openKey)

const writeOpen = (context: Context, open: Open | null) => saveValue(context, openKey, open)

/**
 * Begins to sign in at a cloud storage. The answer tells what to show. Someone who comes back from the page of the
 * provider finds the same code again, also when Android ended the app in the meantime.
 */
export const startCloud = (
  context: Context,
  kind: CloudKind,
): Promise<Pick<Invitation, 'code' | 'url' | 'interval'>> =>
  inTurn(context, 'sign-in', async () => {
    const registration = registrationOf(context, kind)
    let open = await readOpen(context)
    if (open?.kind !== kind || open.until < context.now() + minute) {
      try {
        open = { kind, ...(await clouds[kind].start(context, registration)) }
      } catch (error) {
        throw reachable(error, clouds[kind].name)
      }
      await writeOpen(context, open)
    }
    const { code, url, interval } = open
    return { code, url, interval }
  })

/**
 * Asks whether the person said yes. The first round comes after that, with sync.now or the next time one is due. In the
 * background, `isQuiet` leaves a no for the screen, which tells the person about it.
 */
export const finishCloud = (
  context: Context,
  kind: CloudKind,
  code?: string,
  isQuiet = false,
): Promise<'done' | 'waiting' | 'slower'> =>
  inTurn(context, 'sign-in', async () => {
    const registration = registrationOf(context, kind)
    const open = await readOpen(context)
    if (open?.kind !== kind) {
      const state = await syncState(context)
      // Another window was faster.
      if (state.kind === kind && !state.signedOut) return 'done'
      throw new UserError('This code is too old. Start again.')
    }
    let tokens: Awaited<ReturnType<(typeof clouds)[CloudKind]['finish']>>
    try {
      tokens = await clouds[kind].finish(context, registration, { key: open.key, code })
    } catch (error) {
      const problem = reachable(error, clouds[kind].name)
      // The next question follows anyway, so a short break in the connection does not matter.
      if (problem.status === 503 && !code && context.now() < open.until) return 'waiting'
      // Someone who brought a wrong code may bring the right one next.
      if (!code && !isQuiet) await writeOpen(context, null)
      throw problem
    }
    if (typeof tokens === 'string') return tokens
    await writePlace(context, { kind, tokens })
    await writeOpen(context, null)
    return 'done'
  })

const reachable = (error: unknown, name: string) =>
  error instanceof UserError ? error : new UserError(`${name} could not be reached.`, 503)

/** `known` is the fingerprint of the versions that the device has from here already. Older apps know nothing of them. */
export async function receive(context: Context, data: unknown, known?: string): Promise<Snapshot> {
  const problem = 'This device uses another version of Flugpost. Update both.'
  await bringIn(context, checkSnapshot(data, problem))
  const all = await takeSnapshot(context.db, context.userId, context.now())
  const isKnown = known === undefined || known === printOfAll(all.versions ?? [])
  return isKnown ? { ...all, versions: undefined } : all
}
