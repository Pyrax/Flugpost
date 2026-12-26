import { z } from 'zod'
import { inOwnTurn } from './ai/lock.ts'
import { assertWorks, commandsForAi, isChange } from './ai/permission.ts'
import { monthOf } from './ai/usage.ts'
import { readForPerson } from './ai/work.ts'
import { noteEvening } from './alerting.ts'
import { accountCommands } from './commands/accounts.ts'
import { aiCommands } from './commands/ai.ts'
import { articleCommands } from './commands/articles.ts'
import { chatCommandsOf } from './commands/chat.ts'
import { connectionCommands } from './commands/connections.ts'
import { deviceCommands } from './commands/device.ts'
import { discoverCommands } from './commands/discover.ts'
import { extraCommandsOf } from './commands/extras.ts'
import { feedCommands } from './commands/feeds.ts'
import { folderCommands } from './commands/folders.ts'
import { mailCommands } from './commands/mail.ts'
import { markingCommands } from './commands/marking.ts'
import { packageCommands } from './commands/packages.ts'
import { personalCommands } from './commands/personal.ts'
import { pluginCommandsOf } from './commands/plugins.ts'
import { pushCommands } from './commands/push.ts'
import { savingCommands } from './commands/saving.ts'
import { statisticsCommands } from './commands/statistics.ts'
import { storageCommands } from './commands/storage.ts'
import { summaryCommands } from './commands/summaries.ts'
import { syncCommands } from './commands/sync.ts'
import { wholeCommands } from './commands/whole.ts'
import { syncIfDue } from './connecting.ts'
import {
  type Command,
  type Context,
  type EngineEvent,
  forUser,
  type Host,
  type Role,
  readInput,
  type System,
  UserError,
} from './context.ts'
import type { Db } from './db.ts'
import { deliver } from './deliver.ts'
import { fillGaps } from './feed/previews.ts'
import type { Http } from './http.ts'
import { alertAboutTitles } from './judging.ts'
import { runForOthers } from './mail/privacy.ts'
import { applyMutes } from './muting.ts'
import { shareNews } from './newsfiles/index.ts'
import { announceNews, holdAlerts, releaseAlerts } from './notices.ts'
import { lookForNetwork, onlineSince } from './online.ts'
import { renewPush } from './phone-push.ts'
import { prune } from './prune.ts'
import { refreshDue } from './refresh.ts'
import { watchRoom } from './room.ts'
import { migrate } from './schema.ts'
import { readTrouble, saveValue, type Trouble, troubleKey, troubleOf } from './settings.ts'
import { writeDueSummaries } from './summaries.ts'
import { isDoneIn } from './turns.ts'

const registry = (): Record<string, Command> => commands as unknown as Record<string, Command>

export const commands = {
  ...articleCommands,
  ...markingCommands,
  ...wholeCommands,
  ...feedCommands,
  ...folderCommands,
  ...packageCommands,
  ...personalCommands,
  ...statisticsCommands,
  ...savingCommands,
  ...connectionCommands,
  ...summaryCommands,
  ...discoverCommands,
  ...mailCommands,
  ...aiCommands,
  ...deviceCommands,
  ...chatCommandsOf(registry),
  ...syncCommands,
  ...accountCommands,
  ...pushCommands,
  ...storageCommands,
  ...pluginCommandsOf(registry),
  ...extraCommandsOf(registry),
}

export type Commands = typeof commands
export type CommandName = keyof Commands
export type Input<Name extends CommandName> = z.input<Commands[Name]['input']>
export type Output<Name extends CommandName> = Awaited<ReturnType<Commands[Name]['run']>>

/** How interfaces talk to the engine, whether it runs in the same process or behind HTTP. */
export interface Client {
  call<Name extends CommandName>(name: Name, input: Input<Name>): Promise<Output<Name>>
  /** Reports what changed. Returns a function that stops the reports. */
  subscribe(listener: (event: EngineEvent) => void): () => void
}

interface EngineOptions {
  db: Db
  http: Http
  host: Host
  now?: () => number
}

interface Caller {
  userId: string
  role: Role
  id?: string
  /** A script, a plugin or an AI, which does not get private emails. */
  isForOthers?: boolean
  /** An AI hears of it when a change would do nothing. */
  isAi?: boolean
}

export type Engine = Awaited<ReturnType<typeof createEngine>>

export async function createEngine({ db, http, host, now = Date.now }: EngineOptions) {
  const isNew = await migrate(db)
  const listeners = new Set<(event: EngineEvent) => void>()
  const emit = (event: EngineEvent) => {
    for (const listener of listeners) listener(event)
  }
  const system: System = { ...watchRoom(db, now, emit), http, host, now, emit }
  const unasked: System = { ...system, isUnasked: true }
  // On Android, the background begins with this after a flight, and does not know of the network. A server never flies.
  if (host.kind !== 'server') onlineSince.set(system.db, now())

  function subscribe(listener: (event: EngineEvent) => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  async function call<Name extends CommandName>(
    who: Caller,
    name: Name,
    input: unknown,
  ): Promise<Output<Name>> {
    const definition = Object.hasOwn(commands, name) ? registry()[name] : undefined
    if (!definition) throw new UserError(`There is no command named ${name}.`, 404)
    if (definition.access === 'owner' && who.role !== 'owner')
      throw new UserError('Only an administrator can do this.', 403)
    const wanted = readInput(definition, input)
    const context = forUser(system, who.userId, who.role, who.id)
    if (who.isAi) await assertWorks(context, registry(), name, definition, input ?? {})
    // What syncs goes to another device of the same person, and the snapshot leaves out emails on its own.
    return (await (who.isForOthers && name !== 'sync.exchange'
      ? runForOthers(context, definition, wanted)
      : definition.run(context, wanted))) as Output<Name>
  }

  /** Work that is still running, by name. Asking for it again joins it instead of starting it twice. */
  const running = new Map<string, Promise<unknown>>()
  function once<T>(name: string, run: () => Promise<T>): Promise<T> {
    const already = running.get(name) as Promise<T> | undefined
    if (already) return already
    const work = run().finally(() => running.delete(name))
    running.set(name, work)
    return work
  }

  // A server spreads the feeds of all its people over the next minutes. On a device, one person waits for all of theirs.
  const limit = host.visitsAtOnce ?? (host.kind === 'server' ? 40 : 500)

  /** A round that is running does not know what a hub has told since it began. So another one follows it. */
  let isWaiting = false
  async function fetchNews(): Promise<number> {
    let added = 0
    do {
      isWaiting = false
      await look()
      added += await refreshDue(unasked, limit)
      await lookUp(unasked)
      // Cloudflare allows only so many requests in one go.
    } while (isWaiting && !host.visitsAtOnce)
    return added
  }

  const syncFor = (userId: string) =>
    once(`sync ${userId}`, () => syncQuietly(forUser(system, userId)))

  /**
   * The first may be one that an iPhone had stopped hours ago and that breaks off now. After one that worked, the second
   * has nothing to do.
   */
  const syncWell = (userId: string) => syncFor(userId).then(() => syncFor(userId))

  /** Alerts that come meanwhile ring after that, because they may have changed on another device. */
  const syncAll = () =>
    forEveryone((userId) => holdAlerts(forUser(system, userId), syncWell(userId)))

  /** Whoever finds that the network is back brings in at once what has changed elsewhere, before the news. */
  let catchingUp: Promise<void> | undefined
  const look = async () => {
    if (await lookForNetwork(system)) catchingUp = syncAll().catch(() => {})
  }

  async function sendTo(userId: string, patience?: number): Promise<void> {
    const context = forUser(system, userId)
    // What was read on another device is no news here. But a slow storage does not hold up messages.
    const isSynced = await isDoneIn(syncWell(userId), patience ?? 30_000)
    if (isSynced) await once(`titles ${userId}`, () => hearTitles(context))
    // In a short round, the app tells now what is there. Messages may take longer than the time that it has left.
    if (patience) releaseAlerts(context)
    // Messages can take long, and an iPhone may have stood still in the middle of it. News never wait for that.
    await once(`news ${userId}`, () => quietly(context, 'news', () => announceNews(context)))
    await once(`send ${userId}`, () => quietly(context, 'messages', () => deliver(context)))
  }

  const muteOnce = afterStart(system)
  /** Messages go first and people do not wait for each other, because an AI can take minutes to answer. */
  async function workFor(userId: string): Promise<void> {
    await muteOnce(userId)
    await sendTo(userId)
    const wrote = await once(`think ${userId}`, () => thinkFor(forUser(system, userId)))
    if (wrote) await sendTo(userId)
  }

  async function forEveryone(run: (userId: string) => Promise<unknown>): Promise<void> {
    await Promise.all((await everyone(system)).map((userId) => run(userId)))
  }

  async function work(): Promise<number> {
    isWaiting = true
    // The feeds can take minutes, and until this is done, all that was read elsewhere looks new.
    const syncing = syncAll()
    // Whoever waits for it hears of a failure, also when the feeds fail first.
    syncing.catch(() => {})
    const fetching = once('fetch', fetchNews)
    // A phone ends all this after some minutes, so what is there by then does not wait for the slowest websites.
    if (host.wakesRarely && !(await isDoneIn(fetching, 3 * 60_000))) await forEveryone(sendTo)
    const added = await fetching
    // A phone that nobody looks at tells after this what is there, and not what is still held.
    const synced = Promise.all([syncing, catchingUp]).then(() => noteEvenings(system))
    const shared = synced.then(() => forEveryone((userId) => shareQuietly(unasked, userId)))
    await Promise.all([forEveryone(workFor), shared])
    return added
  }

  /**
   * An iPhone may give a hidden app only half a minute. Then the news come first, also when a slow website is still
   * missing, and pictures and the AI wait for a longer round. A longer one that iOS had stopped hours ago does not know
   * what is due now, so this one never joins it.
   */
  async function workShortly(): Promise<number> {
    const begin = system.now()
    let added = 0
    syncAll().catch(() => {})
    const visits = refreshDue(unasked, limit).then((count) => {
      added = count
    })
    await isDoneIn(visits, 12_000)
    const patience = Math.max(3000, begin + 15_000 - system.now())
    await forEveryone((userId) => sendTo(userId, patience)).then(() => noteEvenings(system))
    return added
  }

  return {
    system,
    isNew,
    call,
    /** Called on a timer by the host, about once a minute. Returns the number of new articles. */
    tick: withPauses(system, (isShort) => (isShort ? workShortly() : work())),
    prune: () => prune(system),
    subscribe,
    client: (userId = 'local', role: Role = 'owner'): Client => ({
      call: (name, input) => call({ userId, role }, name, input),
      subscribe: (listener) =>
        subscribe((event) => {
          if (!event.userId || event.userId === userId) listener(event)
        }),
    }),
  }
}

/** A phone also tells its server how to reach it. */
async function syncQuietly(context: Context): Promise<void> {
  await quietly(context, 'sync', () => syncIfDue(context))
  if (context.host.push) await quietly(context, 'push', () => renewPush(context))
}

/** The news also go to a browser that may not read most websites, or come from another device. */
function shareQuietly(system: System, userId: string): Promise<unknown> {
  const context = forUser(system, userId)
  return quietly(context, 'news files', () => shareNews(context))
}

async function lookUp(system: System): Promise<void> {
  const { visitsAtOnce } = system.host
  try {
    for (let round = 0; round < (visitsAtOnce ? 1 : 6); round++)
      if (!(await fillGaps(system, visitsAtOnce))) return
  } catch (error) {
    console.error('Flugpost: looking up pictures failed.', error)
  }
}

/** The app may have been closed before a mute rule counted for all that is here. That is made up for after the start. */
function afterStart(system: System) {
  const done = new Set<string>()
  return async (userId: string) => {
    if (done.has(userId)) return
    done.add(userId)
    const context = forUser(system, userId)
    await quietly(context, 'filters', () => applyMutes(context))
  }
}

/** Whoever used the shared AI least goes first. What they pay for, the others get for free. */
async function everyone({ db, now }: System): Promise<string[]> {
  const users = await db.all<{ user_id: string }>(
    // Goes from person to person instead of through all that they follow, because this happens every minute.
    `WITH RECURSIVE readers (user_id) AS (SELECT min(user_id) FROM subscriptions UNION ALL
        SELECT (SELECT min(s.user_id) FROM subscriptions s WHERE s.user_id > r.user_id) FROM readers r WHERE r.user_id IS NOT NULL)
      SELECT user_id FROM (SELECT user_id FROM readers r WHERE EXISTS
          (SELECT 1 FROM subscriptions s WHERE s.user_id = r.user_id AND s.deleted = 0)
        UNION SELECT user_id FROM settings WHERE key IN ('secret:sync', 'secret:sync-open') AND value <> 'null') s ORDER BY
      (SELECT sum(input + output) FROM ai_usage u WHERE u.user_id = s.user_id AND u.month = ? AND u.shared = 1)`,
    [monthOf(now())],
  )
  return users.map(({ user_id }) => user_id)
}

/** A server works at any time, and does not fly. */
async function noteEvenings(system: System): Promise<void> {
  if (system.host.kind === 'server') return
  for (const userId of await everyone(system)) await noteEvening(forUser(system, userId))
}

/** Only once a sync is done, because a filter for one of these titles may come with its last file. */
const hearTitles = (context: Context) => quietly(context, 'titles', () => alertAboutTitles(context))

/** Tells whether there is something new to send. */
const thinkFor = (context: Context): Promise<boolean> =>
  inOwnTurn(context, async (turn) => {
    const asked = await quietly(context, 'ai', () => readForPerson(context, turn))
    const wrote = await quietly(context, 'summaries', () => writeDueSummaries(context, turn))
    // An alert may look for a word in the titles that the turn brought along.
    return Boolean(asked || wrote || turn.hasNews)
  })

const minute = 60_000

/**
 * What goes wrong in a round is noted, so the round itself only fails when nothing can be stored: on a full disk, or
 * after the last row that Cloudflare writes on a day. Every minute it would then ask the same websites and send the same
 * messages again, because nobody remembers that it did. So the next rounds come later and later, up to an hour, and
 * first try to store something. Cloudflare forgets this between two rounds, so there each one begins with that. As soon
 * as the disk has room again, the next round comes at once.
 */
function withPauses(system: System, round: (isShort: boolean) => Promise<number>) {
  let failures = 0
  let restsUntil = 0
  let wasFull = false
  return async (isShort = false): Promise<number> => {
    const time = system.now()
    // A later time is from a clock that was ahead for a while.
    const isFree = wasFull && !system.room.stop()
    if (time < restsUntil && restsUntil <= time + 60 * minute && !isFree) return 0
    // Several rounds wait for the same slow website. When they fail together, that counts once.
    const before = failures
    try {
      if (before > 0) await system.room.tryAgain()
      if (before > 0 || system.host.visitsAtOnce)
        await saveValue({ ...system, userId: 'server' }, troubleKey('round'), null)
      const added = await round(isShort)
      failures = 0
      return added
    } catch (error) {
      failures = Math.max(failures, before + 1)
      wasFull = system.room.stop()?.kind === 'full'
      restsUntil = system.now() + Math.min(60, 2 ** failures) * minute
      throw error
    }
  }
}

const rest = 10 * minute

/**
 * After a failure, a step rests for ten minutes instead of failing every minute. The steps do not depend on each other:
 * a failing AI service must not stop messages or syncing.
 */
async function quietly<T>(
  context: Context,
  step: string,
  run: () => Promise<T>,
): Promise<T | undefined> {
  const { db, userId, now } = context
  const trouble = await readTrouble(db, userId, step)
  // A later time is from a clock that was ahead for a while.
  if (trouble && trouble.until > now() && trouble.until <= now() + rest) return undefined
  let next: Trouble | null = null
  let result: T | undefined
  try {
    result = await run()
  } catch (error) {
    next = troubleOf(error, now() + rest)
    if (!(error instanceof UserError)) console.error(`Flugpost: ${step} failed. ${error}`, error)
  }
  const needsAi = step === 'ai' || step === 'summaries'
  // Without a failure, there may just have been nothing to do. Only an answer of the AI ends its trouble, see askFor.
  if (!next && (!trouble || needsAi)) return result
  await saveValue(context, troubleKey(step), next)
  context.changed(needsAi ? 'ai' : 'connections')
  return result
}

/** Name, description and JSON schema of every command that an AI may use, for MCP. */
export const describeCommands = () =>
  commandsForAi(registry()).map(([name, command]) => ({
    name,
    summary: command.summary,
    effect: command.effect,
    /** The assistant of the app never runs these without a yes. */
    asks: isChange(name, command),
    opens: Boolean(command.opens),
    schema: z.toJSONSchema(command.input, { io: 'input' }),
  }))
