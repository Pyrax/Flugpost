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
import { isEmpty, isLongAgo, lately, namesOf, type Told, without } from './parts.ts'
import { markOldRead } from './refresh.ts'
import { readValue, saveValue, writeValue } from './settings.ts'
import { checkSnapshot, type Snapshot, takeSnapshot } from './snapshot.ts'
import { mergeSnapshot } from './sync.ts'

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

type Problem = Pick<SyncState, 'error' | 'signedOut' | 'isFull'>

interface Progress extends Problem {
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
  const progress = await exchange({ context, place, before: { at: 0 }, isWanted: async () => true })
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
    const before = (await readProgress(context)) ?? { at: 0 }
    const isWanted = () => isCurrent(context, place)
    const round = { context, place, before, isWanted }
    await keepProgress(round, await exchange(round))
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

interface Round<Kind extends Place = Place> {
  context: Context
  place: Kind
  /** What the last round found out. */
  before: Progress
  /** Whether the place is still the one in use. */
  isWanted: () => Promise<boolean>
}
type Result = Omit<Progress, 'at'>

/** When a backup was restored during the round, bringIn has removed `told`, and it stays so. */
async function keepProgress({ context, place, before }: Round, progress: Progress) {
  const isRestored = before.told && !(await readProgress(context))?.told
  await keep(context, place, stateKey, isRestored ? { ...progress, told: undefined } : progress)
}

/**
 * Gives what is new here and takes what is new elsewhere. Returns what the next time has to know. What went wrong is a
 * part of that, because the rest of the round still counts.
 */
async function exchange({ place, ...round }: Round): Promise<Progress> {
  const at = round.context.now()
  try {
    return {
      at,
      ...(place.kind === 'server'
        ? await exchangeWithServer({ place, ...round })
        : await exchangeFiles({ place, ...round })),
    }
  } catch (error) {
    const { told, prints, seen } = round.before
    return { at, told, prints, seen, ...problemOf(place, error) }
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
  const response = await context
    .http(`${url.replace(/\/+$/, '')}/api/pair`, {
      method: 'POST',
      own: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, name: 'Phone' }),
    })
    .catch(() => {
      throw new UserError(
        `${new URL(url).host} could not be reached. Is this phone in the same network?`,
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

type ServerPlace = Extract<Place, { kind: 'server' }>
type FilePlace = Exclude<Place, { kind: 'server' }>

async function exchangeWithServer({
  context,
  place,
  before,
  isWanted,
}: Round<ServerPlace>): Promise<Result> {
  const { db, userId } = context
  const now = context.now()
  const told = before.told && !isLongAgo(before.told, now) ? before.told : undefined
  const recent = await takeSnapshot(db, userId, now, lately(now))
  const names = new Set([...(told?.names ?? []), ...namesOf(recent)])
  const text = await askServer(
    context,
    place,
    told
      ? { data: without(recent, told.names), seen: [...names] }
      : { data: await takeSnapshot(db, userId, now) },
  )
  const answer = check(read(text))
  if (await isWanted()) await bringIn(context, answer)
  // An older server always answers with everything.
  if (answer.isPart) for (const name of namesOf(answer)) names.add(name)
  return { told: { at: told?.at ?? now, names: [...names] } }
}

/**
 * Every device has two files of its own: a large one with everything, which it writes about once a day, and a small one
 * with what changed since. Both have the same form, so older versions of Flugpost read them like files of two devices.
 */
async function exchangeFiles(round: Round<FilePlace>): Promise<Result> {
  const { context, place, isWanted } = round
  const { db, userId } = context
  const folder = await openFolder(context, place)
  const files = (await folder.list()).filter(({ name }) =>
    /^flugpost(-[a-z0-9]+)?\.json$/.test(name),
  )
  const arrived = await readFiles(round, folder, files)
  if (!arrived) return {}
  const { own, names, state } = arrived
  let { problem } = arrived
  const { told } = state
  const now = context.now()
  // An hour more, for a clock that was set right in between.
  const since = Math.min(told?.at ?? now, now) - 60 * minute
  const recent = await takeSnapshot(db, userId, now, { since })
  // What came from the file of another device does not have to be in this one as well.
  const elsewhere = new Set([...(told?.names ?? []), ...names])
  const left = namesOf(recent).filter((name) => elsewhere.has(name))
  const news = without(recent, left)
  if (told) told.names = left

  const write = async (name: string, data: Snapshot) => {
    const old = files.find((file) => file.name === name)
    const print = printOf(data)
    const [held = '', ...others] = state.prints[name] ?? []
    if ((old && print === held) || !(await isWanted())) return
    state.prints[name] = [held, print, ...others.slice(0, 2)]
    await keepProgress(round, { at: now, ...state })
    await folder.write(name, JSON.stringify(data), old)
    state.prints[name] = [print, held, ...others.slice(0, 2)]
    const written = (await folder.list()).find((file) => file.name === name)
    if (written?.version) state.seen[written.id] = written.version
  }
  const isThere = files.some(({ name }) => name === own.large)
  try {
    if (!told || !isThere || isLongAgo(told, now)) {
      await write(own.large, await takeSnapshot(db, userId, now))
      state.told = { at: now, names: namesOf(recent) }
    } else if (!isEmpty(news)) await write(own.small, news)
  } catch (error) {
    problem = error
  }
  return { ...state, ...(problem ? problemOf(place, problem) : {}) }
}

/** Takes over what other devices wrote. Undefined when the place is no longer in use. */
async function readFiles(
  { context, before, isWanted }: Round<FilePlace>,
  folder: SharedFolder,
  files: SharedFile[],
) {
  const state = {
    told: before.told,
    prints: { ...before.prints },
    seen: {} as Record<string, string>,
  }
  const names: string[] = []
  let own = await ownFiles(context)
  let problem: unknown
  // Trouble with the file of one device must not keep this one from sending its own.
  const attempt = (step: () => Promise<void>) =>
    step().catch((error: unknown) => {
      problem ??= error
    })
  const found: { file: SharedFile; data: { savedAt?: number } }[] = []
  for (const file of files) {
    if (file.version && before.seen?.[file.id] === file.version) {
      state.seen[file.id] = file.version
      continue
    }
    await attempt(async () => {
      const text = await folder.read(file)
      const data = text === undefined ? undefined : read(text)
      // Otherwise it is gone, or another device is still writing it.
      if (data) found.push({ file, data })
    })
    if (!(await isWanted())) return undefined
  }
  // The latest one first, so that a new device never takes the word of one that nobody uses any more.
  found.sort((a, b) => (b.data.savedAt ?? 0) - (a.data.savedAt ?? 0))
  const bringFile = async (name: string, data: { savedAt?: number }) => {
    const isOwn = name === own.large || name === own.small
    const prints = isOwn ? state.prints[name] : undefined
    const print = isOwn ? printOf(data) : ''
    if (prints?.[0] === print) return
    const snapshot = check(data)
    if (prints?.includes(print)) {
      // An upload arrived whose answer got lost.
      state.prints[name] = [print, ...prints.filter((other) => other !== print)]
      if (name === own.large) state.told = { at: snapshot.savedAt, names: namesOf(snapshot) }
      return
    }
    await bringIn(context, snapshot)
    // This database is a copy of another one, or an old one that came back. From now on, it has files of its own.
    if (prints) own = await ownFiles(context, true)
    if (prints || !isOwn) names.push(...namesOf(snapshot))
    // The person has chosen a place again where this device was before.
    else state.prints[name] = [print]
  }
  for (const { file, data } of found)
    await attempt(async () => {
      await bringFile(file.name, data)
      if (file.version) state.seen[file.id] = file.version
    })
  return { own, names, state, problem }
}

/** Without `seen`, the answer is everything of both. */
async function askServer(
  { http }: Context,
  { url, token }: ServerPlace,
  input: { data: Snapshot; seen?: string[] },
): Promise<string> {
  const response = await http(`${url.replace(/\/+$/, '')}/api/call/sync.exchange`, {
    method: 'POST',
    own: true,
    ...wholeFile,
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
async function openFolder(context: Context, place: FilePlace): Promise<SharedFolder> {
  if (place.kind === 'folder') return localFolder(context, place)
  if (place.kind === 'webdav') return webdavFolder(context, place)
  return openCloud(context, place.kind, place.tokens, (tokens) =>
    keep(context, place, placeKey, { ...place, tokens }),
  )
}

/** What a snapshot holds, whenever it was taken. */
const printOf = (snapshot: object) => hashId(JSON.stringify({ ...snapshot, savedAt: 0 }))

/** The names of the two files of this device. `anew` gives it others. */
async function ownFiles(context: Context, anew = false) {
  let id = anew ? undefined : await readValue<string>(context.db, context.userId, 'device:id')
  if (!id) {
    id = newId(context.now())
    await saveValue(context, 'device:id', id)
  }
  return { large: `flugpost-${id}.json`, small: `flugpost-${id}new.json` }
}

/** Takes over what changed elsewhere. New mute rules then also count for the articles that are here. */
export async function bringIn(
  context: Context,
  snapshot: Snapshot,
  restores = false,
): Promise<void> {
  const { db, userId, changed } = context
  if (isEmpty(snapshot)) return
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
  // What comes back is no recent change, so the other devices only learn of it when they are told everything.
  if (restores)
    await db.run(
      "UPDATE settings SET value = json_remove(value, '$.told') WHERE user_id = ? AND key = ?",
      [userId, stateKey],
    )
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

/** With the names of what the other device has seen, only the rest of the latest changes comes back. */
export async function receive(context: Context, data: unknown, seen?: string[]): Promise<Snapshot> {
  const { db, userId } = context
  const problem = 'This device uses another version of Flugpost. Update both.'
  await bringIn(context, checkSnapshot(data, problem))
  const now = context.now()
  return seen
    ? without(await takeSnapshot(db, userId, now, lately(now)), seen)
    : takeSnapshot(db, userId, now)
}
