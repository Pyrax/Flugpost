import { checkArrival } from './address.ts'
import { openCloud, SignedOutError } from './clouds/index.ts'
import { type SharedFile, type SharedFolder, wholeFile } from './clouds/types.ts'
import { webdavFolder } from './clouds/webdav.ts'
import { type Context, UserError } from './context.ts'
import { hashId, newId } from './id.ts'
import { applyMutes } from './muting.ts'
import { isEmpty, isLongAgo, lately, namesOf, without } from './parts.ts'
import {
  keep,
  type Place,
  type Progress,
  placeKey,
  problemOf,
  readProgress,
  stateKey,
} from './places.ts'
import { markOldRead } from './readers.ts'
import { readSettings, readValue, saveValue } from './settings.ts'
import { checkSnapshot, type Snapshot, takeSnapshot } from './snapshot.ts'
import { mergeSnapshot } from './sync.ts'

export interface Round<Kind extends Place = Place> {
  context: Context
  place: Kind
  /** What the last round found out. */
  before: Progress
  /** Whether the place is still the one in use. */
  isWanted: () => Promise<boolean>
}

type Result = Omit<Progress, 'at'>

/** When a backup was restored during the round, bringIn has removed `told`, and it stays so. */
export async function keepProgress({ context, place, before }: Round, progress: Progress) {
  const isRestored = before.told && !(await readProgress(context))?.told
  await keep(context, place, stateKey, isRestored ? { ...progress, told: undefined } : progress)
}

/**
 * Gives what is new here and takes what is new elsewhere. Returns what the next time has to know. What went wrong is a
 * part of that, because the rest of the round still counts.
 */
export async function exchange({ place, ...round }: Round): Promise<Progress> {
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

export type ServerPlace = Extract<Place, { kind: 'server' }>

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
  // Without `seen`, the answer is everything of both.
  const text = await askServer(
    context,
    place,
    'sync.exchange',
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
  const recent = await takeSnapshot(db, userId, now, lately(Math.min(told?.at ?? now, now)))
  // What came from the file of another device does not have to be in this one as well.
  const elsewhere = new Set([...(told?.names ?? []), ...names])
  for (const name of told?.own ?? []) elsewhere.delete(name)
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
      // All of it is in the large one. An update that wants something gone from the storage must not leave it here.
      if (!told && files.some(({ name }) => name === own.small))
        await write(own.small, without(recent, state.told.names))
    } else if (!isEmpty(news)) {
      await write(own.small, news)
      told.own = namesOf(news)
    }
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
      else if (state.told) state.told.own = namesOf(snapshot)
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

/** Runs a command on a server. */
export async function askServer(
  { http }: Context,
  { url, token }: ServerPlace,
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
  if (!response.ok) throw new UserError(reasonIn(response), response.status)
  return response.text
}

/** A server says itself what is wrong, but something in between may answer with a page. */
function reasonIn({ status, text }: { status: number; text: string }): string {
  try {
    const { error } = JSON.parse(text) as { error?: unknown }
    if (typeof error === 'string' && error) return error.slice(0, 300)
  } catch {}
  return `The server answered with error ${status}.`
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

/**
 * Takes over what changed elsewhere. New mute rules then also count for the articles that are here. Lists are only
 * loaded again when something else belongs into them, not when an article was read.
 */
export async function bringIn(
  context: Context,
  snapshot: Snapshot,
  restores = false,
): Promise<void> {
  const { db, userId, changed } = context
  if (isEmpty(snapshot)) return
  const visited = async () =>
    new Map(
      (
        await db.all<{ id: string; folder: string | null }>(
          `SELECT s.feed_id AS id, s.folder_id AS folder FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
          WHERE s.user_id = ? AND s.deleted = 0 AND f.fetched_at IS NOT NULL`,
          [userId],
        )
      ).map(({ id, folder }) => [id, folder]),
    )
  const known = await visited()
  const old = await readSettings(db, userId)
  const hasNews = await mergeSnapshot(context, snapshot, restores)
  const followed = await visited()
  // Someone else on this server follows the feed for long, so its first visit is over.
  if (hasNews)
    for (const id of followed.keys()) if (!known.has(id)) await markOldRead(context, id, userId)
  // Also without news, because the app may have been closed before this was done the last time.
  await applyMutes(context)
  if (!hasNews) return
  const { order, mergeStories } = await readSettings(db, userId)
  const isMoved = [...known].some(([id, folder]) => followed.get(id) !== folder)
  if (isMoved || order !== old.order || mergeStories !== old.mergeStories) changed('lists')
  // What comes back is no recent change, so the other devices only learn of it when they are told everything.
  if (restores)
    await db.run(
      "UPDATE settings SET value = json_remove(value, '$.told') WHERE user_id = ? AND key = ?",
      [userId, stateKey],
    )
  changed('feeds', 'articles', 'settings', 'rules', 'summaries', 'notices')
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
