import { z } from 'zod'
import { asksAlways } from './ai/chat.ts'
import { monthOf } from './ai/usage.ts'
import { readForPerson } from './ai/work.ts'
import { accountCommands } from './commands/accounts.ts'
import { aiCommands } from './commands/ai.ts'
import { articleCommands } from './commands/articles.ts'
import { chatCommandsOf } from './commands/chat.ts'
import { connectionCommands } from './commands/connections.ts'
import { discoverCommands } from './commands/discover.ts'
import { feedCommands } from './commands/feeds.ts'
import { personalCommands } from './commands/personal.ts'
import { pluginCommandsOf } from './commands/plugins.ts'
import { savingCommands } from './commands/saving.ts'
import { summaryCommands } from './commands/summaries.ts'
import { syncCommands } from './commands/sync.ts'
import {
  type Command,
  type Context,
  type EngineEvent,
  forUser,
  type Host,
  type Role,
  type System,
  UserError,
} from './context.ts'
import type { Db } from './db.ts'
import { deliver } from './deliver.ts'
import { fillGaps } from './feed/previews.ts'
import type { Http } from './http.ts'
import { announceNews } from './notices.ts'
import { syncIfDue } from './places.ts'
import { prune } from './prune.ts'
import { refreshDue } from './refresh.ts'
import { migrate } from './schema.ts'
import { readTrouble, type Trouble, troubleKey, writeValue } from './settings.ts'
import { writeDueSummaries } from './summaries.ts'

const registry = (): Record<string, Command> => commands as unknown as Record<string, Command>

export const commands = {
  ...articleCommands,
  ...feedCommands,
  ...personalCommands,
  ...savingCommands,
  ...connectionCommands,
  ...summaryCommands,
  ...discoverCommands,
  ...aiCommands,
  ...chatCommandsOf(registry),
  ...syncCommands,
  ...accountCommands,
  ...pluginCommandsOf(registry),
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

export interface EngineOptions {
  db: Db
  http: Http
  host: Host
  now?: () => number
}

export type Engine = Awaited<ReturnType<typeof createEngine>>

const localUser = 'local'

export async function createEngine({ db, http, host, now = Date.now }: EngineOptions) {
  await migrate(db)
  const listeners = new Set<(event: EngineEvent) => void>()
  const emit = (event: EngineEvent) => {
    for (const listener of listeners) listener(event)
  }
  const system: System = { db, http, host, now, emit }

  async function call<Name extends CommandName>(
    who: { userId: string; role: Role; id?: string },
    name: Name,
    input: unknown,
  ): Promise<Output<Name>> {
    const definition = Object.hasOwn(commands, name) ? registry()[name] : undefined
    if (!definition) throw new UserError(`There is no command named ${name}.`, 404)
    if (definition.access === 'owner' && who.role !== 'owner')
      throw new UserError('Only an administrator can do this.', 403)
    const parsed = definition.input.safeParse(input ?? {})
    if (!parsed.success) throw new UserError(problem(parsed.error))
    return (await definition.run(
      forUser(system, who.userId, who.role, who.id),
      parsed.data,
    )) as Output<Name>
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

  async function lookUp(): Promise<void> {
    const { visitsAtOnce } = host
    try {
      for (let round = 0; round < (visitsAtOnce ? 1 : 6); round++)
        if (!(await fillGaps(system, visitsAtOnce))) return
    } catch (error) {
      console.error('Flugpost: looking up pictures failed.', error)
    }
  }

  async function fetchNews(): Promise<number> {
    const added = await refreshDue(system, host.visitsAtOnce)
    await lookUp()
    return added
  }

  /** Messages go first and people do not wait for each other, because an AI can take minutes to answer. */
  async function workFor(userId: string): Promise<void> {
    const context = forUser(system, userId)
    const send = () => once(`send ${userId}`, () => sendFor(context))
    await send()
    const wrote = await once(`think ${userId}`, () => thinkFor(context))
    if (wrote) await send()
  }

  async function work(): Promise<number> {
    const added = await once('fetch', fetchNews)
    // Whoever used the shared AI least goes first. What they pay for, the others get for free.
    const users = await db.all<{ user_id: string }>(
      `SELECT user_id FROM (SELECT user_id FROM subscriptions WHERE deleted = 0
          UNION SELECT user_id FROM settings WHERE key IN ('secret:sync', 'secret:sync-open') AND value <> 'null') s ORDER BY
        (SELECT sum(input + output) FROM ai_usage u WHERE u.user_id = s.user_id AND u.month = ? AND u.shared = 1)`,
      [monthOf(system.now())],
    )
    await Promise.all(users.map(({ user_id: userId }) => workFor(userId)))
    return added
  }

  return {
    system,
    call,
    /** Called on a timer by the host, about once a minute. Returns the number of new articles. */
    tick: work,
    prune: () => prune(system),
    subscribe(listener: (event: EngineEvent) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    client(userId = localUser, role: Role = 'owner'): Client {
      return {
        call: (name, input) => call({ userId, role }, name, input),
        subscribe(listener) {
          const mine = (event: EngineEvent) => {
            if (!event.userId || event.userId === userId) listener(event)
          }
          listeners.add(mine)
          return () => {
            listeners.delete(mine)
          }
        },
      }
    },
  }
}

async function sendFor(context: Context): Promise<void> {
  await quietly(context, 'news', () => announceNews(context))
  await quietly(context, 'messages', () => deliver(context))
  await quietly(context, 'sync', () => syncIfDue(context))
}

/** Tells whether there is something new to send. */
async function thinkFor(context: Context): Promise<boolean> {
  const asked = await quietly(context, 'ai', () => readForPerson(context))
  const wrote = await quietly(context, 'summaries', () => writeDueSummaries(context))
  return Boolean(asked || wrote)
}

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
  if (trouble && trouble.until > now()) return undefined
  let next: Trouble | null = null
  let result: T | undefined
  try {
    result = await run()
  } catch (error) {
    next = {
      message: error instanceof UserError ? error.message : 'This failed for an unknown reason.',
      until: now() + 10 * 60_000,
    }
    if (!(error instanceof UserError)) console.error(`Flugpost: ${step} failed. ${error}`, error)
  }
  if (!next && !trouble) return result
  const { sql, params } = writeValue(userId, troubleKey(step), next, now())
  await db.run(sql, params)
  context.changed(step === 'ai' || step === 'summaries' ? 'ai' : 'settings')
  return result
}

function problem(error: z.ZodError): string {
  const [issue] = error.issues
  if (!issue) return 'The input is not valid.'
  // Messages written for people end with a full stop. The others are for programs and the AI, and name the field.
  if (issue.message.endsWith('.')) return issue.message
  if (issue.code === 'too_big' && issue.origin === 'string')
    return `This is too long. At most ${issue.maximum} characters fit.`
  const field = issue.path.join('.')
  return field ? `“${field}” is not valid (${issue.message}).` : `${issue.message}.`
}

/** Name, description and JSON schema of every command that an AI may use, for MCP. */
export const describeCommands = () =>
  Object.entries(registry())
    .filter(([name, { access }]) => !access && !name.startsWith('chat.'))
    .map(([name, { summary, effect, opens, input }]) => ({
      name,
      summary,
      effect,
      /** The assistant of the app never runs these without a yes. */
      asks: asksAlways.has(name),
      opens: Boolean(opens),
      schema: z.toJSONSchema(input, { io: 'input' }),
    }))
