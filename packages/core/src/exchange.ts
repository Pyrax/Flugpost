import { changesSince, followAlerts, readForms } from './alerting.ts'
import { LimitError, openCloud, SignedOutError } from './clouds/index.ts'
import { type SharedFile, type SharedFolder, wholeFile } from './clouds/types.ts'
import { webdavFolder } from './clouds/webdav.ts'
import { type Context, UserError } from './context.ts'
import { chunk } from './db.ts'
import { tellExtras } from './extras.ts'
import { isOnHome } from './home.ts'
import { hashId } from './id.ts'
import { type Ages, ageOf, leftovers, removeAll } from './leftovers.ts'
import { nextMoment } from './moments.ts'
import { about, monthsOf, printOfMonth } from './months.ts'
import { applyMutes } from './muting.ts'
import { noteNames } from './newsfiles/names.ts'
import { isHeldUp, signInFirst } from './online.ts'
import { isEmpty, isLongAgo, lately, nameOf, namesOf, type Told, without } from './parts.ts'
import {
  deviceId,
  isResting,
  keep,
  type Place,
  type Problem,
  type Progress,
  placeKey,
  problemOf,
  readStatus,
  stateKey,
  whoAnswers,
} from './places.ts'
import { markOldRead } from './readers.ts'
import { askServer, type ServerPlace } from './server.ts'
import { readSettings } from './settings.ts'
import { checkSnapshot, readBookmarks, type Snapshot, sentDays, takeSnapshot } from './snapshot.ts'
import { mergeSnapshot } from './sync.ts'
import { firstTexts, type Kept, keptTexts, missingIn, partWith } from './texts.ts'
import { noteThinker, otherThinker, ownThinker } from './thinkers.ts'

export interface Round<Kind extends Place = Place> {
  context: Context
  place: Kind
  /** What the last round found out. */
  before: Progress
  /** Whether the place is still the one in use. */
  isWanted: () => Promise<boolean>
  /** Whether it also tries again what has failed before, such as when a person waits for it. */
  isAsked?: boolean
  /** Who was there just before it, see `whoAnswers`, until it lets the device in. */
  met?: string
}

type Result = Omit<Progress, 'at'>

/**
 * When a backup was restored during the round, bringIn has removed `told`, and it stays so. On Android, the window may
 * have slept in the middle of a round while the background did another one, which knows more.
 */
export async function keepProgress({ context, place, before }: Round, progress: Progress) {
  const stored = await readStatus(context)
  if (stored && stored.at !== before.at) return
  const isRestored = before.told && !stored?.told
  await keep(context, place, stateKey, isRestored ? { ...progress, told: undefined } : progress)
  before.at = progress.at
}

/**
 * Gives what is new here and takes what is new elsewhere. Returns what the next time has to know. What went wrong is a
 * part of that, because the rest of the round still counts.
 */
export async function exchange(round: Round): Promise<Progress> {
  const { context, place } = round
  const at = context.now()
  try {
    await tellExtras(round.context)
    return {
      at,
      ...(place.kind === 'server'
        ? await exchangeWithServer(Object.assign(round, { place }))
        : await exchangeFiles(Object.assign(round, { place }))),
    }
  } catch (error) {
    const { told, prints, seen, ages, failed } = round.before
    return { at, told, prints, seen, ages, failed, ...(await troubleOf(round, error)) }
  }
}

/** What a server gets, and what it answers. */
interface Sent {
  data: Snapshot
  seen?: string[]
  /** Of which saved articles the device has the text. Those that the server lacks are the `wanted` ones. */
  kept?: Kept[]
  /** What the last answer had no room for. */
  texts?: string[]
  /** The last one that the server has named. */
  moment?: string
}
type Answer = Snapshot & {
  wanted?: string[]
  /** The bookmarks that did not fit into this answer. */
  more?: string[]
  /** Of bookmarks that came to the server lately. The device has them now and need not get them again. */
  names?: string[]
  moment?: string
  /** The server does not know the moment that the device has named. */
  isRestored?: boolean
}

export type FilePlace = Exclude<Place, { kind: 'server' }>

async function troubleOf(round: Round, error: unknown): Promise<Problem> {
  const { context, place, before, met } = round
  // When someone new gave no clear answer after all, the others have still refused.
  let refusals = met ? before.refusals : undefined
  if (!(error instanceof UserError && 'url' in place))
    return { ...problemOf(place, error), refusals }
  if (error instanceof SignedOutError) {
    refusals = { ...before.refusals }
    // At once, because the device may be in another network soon.
    for (const who of [met, await whoAnswers(context, place)])
      if (who) refusals[who] = context.now()
  }
  // In a hotel, a page of the network looks like the wrong answer of a storage or a server.
  const isHotel = await isHeldUp(context, place.url)
  return { ...(isHotel ? { error: signInFirst } : problemOf(place, error)), refusals }
}

/** Telling everything did not work. */
const failedNow = async (
  round: Round,
  { failed }: Pick<Progress, 'failed'>,
  error: unknown,
  at: number,
) => ({
  at,
  count: (failed?.count ?? 0) + 1,
  problem: await troubleOf(round, error),
})

async function exchangeWithServer(round: Round<ServerPlace>): Promise<Result> {
  const { context, place, before, isWanted, isAsked } = round
  const { db, userId } = context
  const now = context.now()
  const thinker = await ownThinker(context)
  let isReached = false
  let isRestored = false
  const tell = async (told?: Told): Promise<Told> => {
    let moment = told?.moment
    const recent = sinceArrival(place, await takeSnapshot(db, userId, now, newHere(context, told)))
    const names = new Set([...(told?.names ?? []), ...namesOf(recent)])
    const ask = async (input: Sent) => {
      const sent = { ...input, data: { ...input.data, thinker }, moment }
      const text = read(await askServer(context, place, 'sync.exchange', sent, wholeFile))
      round.met = undefined
      const answer: Answer = check(text)
      const { wanted, more = [], names: known = [], ...state } = text as Partial<Answer>
      if (await isWanted()) await bringIn(context, sinceArrival(place, answer))
      isReached = true
      // A restored server has to say so again each time, until it was told everything.
      if (state.isRestored) isRestored = true
      else moment = state.moment ?? moment
      // An older server always answers with everything.
      for (const name of answer.isPart ? namesOf(answer) : known) names.add(name)
      // Both have all of these by now, also when the next answer gets lost.
      if (told) Object.assign(told, { names: [...names], moment })
      return { answer, wanted, more }
    }
    /** What an answer had no room for comes with the next ones, so that a phone never has all texts in memory. */
    const send = async (input: Sent) => {
      const { answer, wanted, more } = await ask(input)
      const data = about([], answer)
      let [texts, last] = [more, Number.POSITIVE_INFINITY]
      while (texts.length > 0 && texts.length < last && (await isWanted())) {
        last = texts.length
        texts = (await ask({ data, texts })).more
      }
      return { bookmarks: answer.bookmarks, wanted }
    }
    const sendPart = (data: Snapshot, texts?: string[]) => {
      for (const name of namesOf(data)) names.add(name)
      return send({ data, seen: [...names], texts })
    }
    if (told) await sendPart(without(recent, told.names))
    else {
      const span = { days: sentDays, bookmarks: 'none' } as const
      const data = sinceArrival(place, await takeSnapshot(db, userId, now, span))
      const kept = await keptTexts(context)
      const { wanted, bookmarks } = await send({ data, kept })
      const there = bookmarks.map(({ id }): Kept => [id, 2])
      // Each part that arrived is there, also when the next one gets lost.
      for (const ids of chunk(wanted ?? missingIn(there, kept), 100)) {
        const part = await partWith(context, data, ids)
        // It has nothing to say about them, and looking for that takes a server long.
        if (part.bookmarks.length > 0 && (await isWanted())) await sendPart(part, [])
      }
    }
    return { at: told?.at ?? now, names: [...names], moment }
  }
  // This also shows whether the server can be reached at all, before everything is collected for it.
  const told = before.told && (await tell(before.told))
  if (told && !isRestored && !isLongAgo(told, now)) return { told, isReached }
  let { failed } = before
  if (isAsked || !isResting(before, now))
    try {
      return { told: await tell(), isReached }
    } catch (error) {
      // Tomorrow it works again at once.
      if (error instanceof LimitError) throw error
      failed = await failedNow(round, before, error, now)
    }
  return { told, failed, isReached, ...failed?.problem }
}

/** Leaves out which feeds were removed before this device came to the place, see `arrivedAt`. */
const sinceArrival = <Data extends Snapshot>({ arrivedAt = 0 }: Place, data: Data): Data => ({
  ...data,
  feeds: data.feeds.map((feed) =>
    (feed.removedAt ?? 0) > arrivedAt ? feed : { ...feed, removedAt: undefined },
  ),
})

/** What the place may not know yet. A server passes on what came to it, and a device does not have to. */
function newHere({ host, now }: Context, told: Told | undefined) {
  return { ...lately(Math.min(told?.at ?? now(), now())), isOwn: host.kind !== 'server' }
}

/**
 * Every device has files of its own: a large one with everything but the bookmarks, which it writes about once a day, one
 * for the bookmarks of each month, see months.ts, and a small one with what changed since. All have the same form, so
 * older versions of Flugpost read them like files of so many devices.
 */
async function exchangeFiles(round: Round<FilePlace>): Promise<Result> {
  const { context, place, isWanted, isAsked } = round
  const { db, userId } = context
  const folder = await openFolder(context, place)
  const all = await folder.list()
  await noteNames(context, all)
  const files = all.filter(({ name }) => /^flugpost(-[a-z0-9]+)?\.json$/.test(name))
  round.met = undefined
  const arrived = await readFiles(round, folder, files)
  if (!arrived) return {}
  const { own, names, state } = arrived
  let { problem } = arrived
  const { told } = state
  const now = context.now()
  const thinker = await ownThinker(context)
  const recent = sinceArrival(place, await takeSnapshot(db, userId, now, newHere(context, told)))
  // What came from the file of another device does not have to be in this one as well.
  const elsewhere = new Set([...(told?.names ?? []), ...names])
  for (const name of told?.own ?? []) elsewhere.delete(name)
  const left = namesOf(recent).filter((name) => elsewhere.has(name))
  const news = without(recent, left)
  if (told) told.names = left

  const written = new Set<string>()
  const write: Write = async (name, data, print = printOf(data)) => {
    const old = files.find((file) => file.name === name)
    const [held = '', ...others] = state.prints[name] ?? []
    if ((old && print === held) || !(await isWanted())) return
    state.prints[name] = [held, print, ...others.slice(0, 2)]
    await keepProgress(round, { at: now, ...state })
    await folder.write(name, JSON.stringify(data), old)
    state.prints[name] = [print, held, ...others.slice(0, 2)]
    written.add(name)
  }
  const isDue = !told || isLongAgo(told, now) || !files.some(({ name }) => name === own.large)
  const waits = isDue && !isAsked && isResting(state, now)
  try {
    if (isDue && !waits) {
      await writeAll(round, now, files, arrived, write)
      state.told = { at: now, names: namesOf(recent), thinker }
      state.failed = undefined
      // All of it is in the others. An update that wants something gone from the storage must not leave it here.
      if (!told && files.some(({ name }) => name === own.small))
        await write(own.small, { ...without(recent, state.told.names), thinker })
      // What they held is in the files of this device now.
      await removeAll(folder, leftovers(files, state, own.has, now), isWanted)
    } else if (told && hasNews(told, news, thinker)) {
      await write(own.small, { ...news, thinker })
      told.own = namesOf(news)
      told.thinker = thinker
    }
  } catch (error) {
    problem = error
    if (isDue && !waits) state.failed = await failedNow(round, state, error, now)
  }
  // Otherwise the next round would load what this one has sent.
  const sent = written.size > 0 ? await folder.list().catch(() => []) : []
  for (const { id, name, version } of sent)
    if (version && written.has(name)) state.seen[id] = version
  return {
    ...state,
    isReached: wasReached(state, written, problem),
    ...(problem ? await troubleOf(round, problem) : waits && state.failed?.problem),
  }
}

/** The others also have to hear when this device gets an AI, so that they take turns from then on. */
const hasNews = (told: Told, news: Snapshot, thinker: string | undefined) =>
  !isEmpty(news) || told.thinker !== thinker

/** Whether it took something. When only the connection broke, files that came before show that it is the right place. */
const wasReached = ({ told, seen }: Arrived['state'], written: Set<string>, problem: unknown) =>
  Boolean(told) ||
  written.size > 0 ||
  (!(problem instanceof UserError) && Object.keys(seen).length > 0)

type Write = (name: string, data: Snapshot, print?: string) => Promise<void>

/** The bookmarks go first, so that the large file never counts before they are there. */
async function writeAll(
  { context, place }: Round,
  now: number,
  files: SharedFile[],
  { own, state }: Pick<Arrived, 'own' | 'state'>,
  write: Write,
): Promise<void> {
  const span = { days: sentDays, bookmarks: 'brief' } as const
  const whole = sinceArrival(place, await takeSnapshot(context.db, context.userId, now, span))
  const old = files.flatMap(({ name }) => own.monthIn(name) ?? [])
  for (const month of await monthsOf(context, whole, old)) {
    const name = own.month(month.name)
    // Most of them are there already. Then nobody has to read all the texts.
    if (old.includes(month.name) && state.prints[name]?.[0] === month.print) continue
    const data = await month.read()
    await write(name, data, printOfMonth(data))
  }
  await write(own.large, { ...whole, bookmarks: [], thinker: await ownThinker(context) })
}

type Arrived = NonNullable<Awaited<ReturnType<typeof readFiles>>>

/** Takes over what other devices wrote. Undefined when the place is no longer in use. */
async function readFiles(round: Round<FilePlace>, folder: SharedFolder, files: SharedFile[]) {
  const { context, place, before, isWanted } = round
  const state = {
    told: before.told,
    prints: { ...before.prints },
    seen: {} as Record<string, string>,
    ages: {} as Ages,
    failed: before.failed,
  }
  const now = context.now()
  // A set, because every device tells of the same tens of thousands of articles.
  const names = new Set<string>()
  const remember = (snapshot: Snapshot) => {
    for (const name of namesOf(snapshot)) names.add(name)
  }
  let own = await ownFiles(context)
  let problem: unknown
  // Trouble with the file of one device must not keep this one from sending its own.
  const attempt = (step: () => Promise<void>) =>
    step().catch((error: unknown) => {
      problem ??= error
    })
  type Found = { file: SharedFile; data: { savedAt?: number } }
  /** Undefined when there is nothing new in it. */
  const load = async (file: SharedFile) => {
    let found: Found | undefined
    if (file.version && before.seen?.[file.id] === file.version) {
      state.seen[file.id] = file.version
      state.ages[file.id] = before.ages?.[file.id] ?? now
      return found
    }
    await attempt(async () => {
      const text = await folder.read(file)
      if (text === undefined) return
      // A folder of this computer has no versions, and nothing has to be merged twice there either.
      const version = file.version ?? hashId(text)
      if (before.seen?.[file.id] === version) {
        state.seen[file.id] = version
        state.ages[file.id] = before.ages?.[file.id] ?? now
        return
      }
      const data = read(text)
      // Otherwise another device is still writing it.
      if (data) found = { file: { ...file, version }, data }
    })
    return found
  }
  const bringFile = async (name: string, data: { savedAt?: number }) => {
    const isOwn = own.has(name)
    const prints = isOwn ? state.prints[name] : undefined
    const snapshot = check(data)
    const print = !isOwn ? '' : own.monthIn(name) ? printOfMonth(snapshot) : printOf(data)
    if (prints?.[0] === print) return
    if (prints?.includes(print)) {
      // An upload arrived whose answer got lost.
      state.prints[name] = [print, ...prints.filter((other) => other !== print)]
      if (name === own.large) state.told = { at: snapshot.savedAt, names: namesOf(snapshot) }
      else if (name === own.small && state.told) state.told.own = namesOf(snapshot)
      return
    }
    await bringIn(context, sinceArrival(place, snapshot))
    // This database is a copy of another one, or an old one that came back. From now on, it has files of its own. The large
    // file shows that first. The print of a month may also differ because another version of the app made it.
    const isCopy = prints && !own.monthIn(name)
    if (isCopy) own = await ownFiles(context, true)
    if (isCopy || !isOwn) remember(snapshot)
    // The person has chosen a place again where this device was before.
    else state.prints[name] = [print]
  }
  const bring = ({ file, data }: Found) =>
    attempt(async () => {
      await bringFile(file.name, data)
      if (file.version) state.seen[file.id] = file.version
      state.ages[file.id] = ageOf(now, before.seen?.[file.id] ? now : data.savedAt)
    })
  const { months = [], others = [] } = Object.groupBy(files, ({ name }) =>
    isMonth(name) ? 'months' : 'others',
  )
  const all: Found[] = []
  for (const file of others) {
    const found = await load(file)
    if (found) all.push(found)
    if (!(await isWanted())) return undefined
  }
  // The latest one first, so that a new device never takes the word of one that nobody uses any more.
  all.sort((a, b) => (b.data.savedAt ?? 0) - (a.data.savedAt ?? 0))
  for (const found of all) await bring(found)
  // There can be hundreds of these. Each one counts at once, because the app may be closed before the last.
  for (const file of months) {
    const found = await load(file)
    if (!(await isWanted())) return undefined
    if (!found) continue
    await bring(found)
    const { told } = state
    await keepProgress(round, {
      ...before,
      ...state,
      told: told && { ...told, names: [...new Set([...told.names, ...names])] },
      seen: { ...before.seen, ...state.seen },
      ages: { ...before.ages, ...state.ages },
    })
  }
  return { own, names, state, problem }
}

/** The folder where the devices meet, wherever it is. */
export async function openFolder(context: Context, place: FilePlace): Promise<SharedFolder> {
  if (place.kind === 'folder') return localFolder(context, place)
  if (place.kind === 'webdav') return webdavFolder(context, place)
  return openCloud(context, place.kind, place.tokens, (tokens) =>
    keep(context, place, placeKey, { ...place, tokens }),
  )
}

/** What a snapshot holds, whenever it was taken. */
const printOf = (snapshot: object) => hashId(JSON.stringify({ ...snapshot, savedAt: 0 }))

const monthName = /b\d{6}(?=\.json$)/
const isMonth = (name: string) => monthName.test(name)

/** The names of the files of this device. `anew` gives it others. */
async function ownFiles(context: Context, anew = false) {
  const id = await deviceId(context, anew)
  const [large, small] = [`flugpost-${id}.json`, `flugpost-${id}new.json`]
  const month = (name: string) => `flugpost-${id}${name}.json`
  /** Which month a file is for, when it is one of this device. */
  const monthIn = (name: string) => {
    const [found] = monthName.exec(name) ?? []
    return found && month(found) === name ? found : undefined
  }
  const has = (name: string) => name === large || name === small || monthIn(name) !== undefined
  return { large, small, month, monthIn, has }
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
  // Where nothing more can be stored, the device still gets what is new here.
  if (!restores) await noteThinker(context, snapshot.thinker).catch(() => {})
  if (isEmpty(snapshot)) return
  // A feed that starts anew has not been visited, but may still have its articles.
  const filled = async () =>
    new Map(
      (
        await db.all<{
          id: string
          folder: string | null
          addedAt: number
          deleted: number
          onHome: number
        }>(
          `SELECT s.feed_id AS id, s.folder_id AS folder, s.added_at AS addedAt, s.deleted,
            ${isOnHome('s.feed_id', '?')} AS onHome FROM subscriptions s
          JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? AND f.article_count > 0`,
          [userId, userId],
        )
      ).map(({ id, ...row }) => [id, row]),
    )
  const known = await filled()
  const [old, rules] = [await readSettings(db, userId), await readForms(context)]
  const hasNews = await mergeSnapshot(context, snapshot, restores)
  const followed = await filled()
  // Someone else on this server follows the feed for long, so its first visit is over. Or it was followed again
  // elsewhere, also without this device knowing that it was gone, and has its articles from before. Those of a feed that
  // is gone count too, because someone may bring it back.
  if (hasNews)
    for (const [id, { addedAt, deleted }] of followed) {
      const before = known.get(id)
      if (before?.addedAt !== addedAt || before.deleted > deleted)
        await markOldRead(context, id, userId)
    }
  // Also without news, because the app may have been closed before this was done the last time.
  await applyMutes(context)
  if (!hasNews) return
  const isMoved = [...known].some(([id, { folder, deleted }]) => {
    const there = followed.get(id)
    return !deleted && (there?.deleted || there?.folder !== folder)
  })
  const isBack = [...known].some(([id, { deleted }]) => deleted && !followed.get(id)?.deleted)
  const isOtherHome = [...known].some(([id, { onHome }]) => onHome !== followed.get(id)?.onHome)
  await followAlerts(context, await changesSince(context, rules, isMoved || isBack), old)
  const { order, mergeStories } = await readSettings(db, userId)
  if (isMoved || order !== old.order || mergeStories !== old.mergeStories) changed('lists')
  if (isOtherHome) changed('home')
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
    remove: async ({ name }) => files.remove?.(folder, name),
  }
}

/**
 * With the names of what the other device has seen, only the rest of the latest changes comes back. When it says which
 * texts it has, it learns which others are wanted. It asks for `texts` when an answer had no room for all of them.
 */
export async function receive(
  context: Context,
  data: unknown,
  { moment, ...how }: Omit<Sent, 'data'>,
): Promise<Answer> {
  const problem = 'This device uses another version of Flugpost. Update both.'
  const sent = checkSnapshot(data, problem)
  await bringIn(context, sent)
  await tellExtras(context).catch(() => {})
  const answer = await answerTo(context, sent, how)
  // Last, so that a backup with this moment in it also has all that came by then.
  const named = await nextMoment(context, moment, !isEmpty(sent) || !isEmpty(answer))
  return { ...answer, thinker: await otherThinker(context, sent.thinker), ...named }
}

async function answerTo(
  context: Context,
  sent: Snapshot,
  { seen, kept, texts }: Omit<Sent, 'data' | 'moment'>,
): Promise<Answer> {
  const { db, userId } = context
  const now = context.now()
  if (texts) return { ...about([], sent), savedAt: now, ...(await firstTexts(context, texts)) }
  if (seen) {
    const news = without(await takeSnapshot(db, userId, now, lately(now)), seen, true)
    const ids = news.bookmarks.map(({ id }) => id)
    return { ...news, ...(await firstTexts(context, ids)) }
  }
  if (!kept) return takeSnapshot(db, userId, now)
  // Before the rest, so that none is named that came too late for this answer.
  const names = (await readBookmarks(db, userId, lately(now))).map(nameOf)
  const here = await keptTexts(context)
  return {
    ...(await takeSnapshot(db, userId, now, { days: sentDays, bookmarks: 'none' })),
    ...(await firstTexts(context, missingIn(kept, here))),
    wanted: missingIn(here, kept),
    names,
  }
}
