import { z } from 'zod'
import { readForPerson } from './ai/work.ts'
import { accountCommands } from './commands/accounts.ts'
import { aiCommands } from './commands/ai.ts'
import { articleCommands } from './commands/articles.ts'
import { chatCommandsOf } from './commands/chat.ts'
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
import { fillGaps } from './feed/previews.ts'
import type { Http } from './http.ts'
import { announceNews, sendNotices } from './notices.ts'
import { syncIfDue } from './places.ts'
import { prune, refreshDue } from './refresh.ts'
import { saveFiles } from './saving.ts'
import { migrate } from './schema.ts'
import { readValue, writeValue } from './settings.ts'
import { writeDueSummaries } from './summaries.ts'

const registry = (): Record<string, Command> => commands as unknown as Record<string, Command>

export const commands = {
  ...articleCommands,
  ...feedCommands,
  ...personalCommands,
  ...savingCommands,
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
    who: { userId: string; role: Role },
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
      forUser(system, who.userId, who.role),
      parsed.data,
    )) as Output<Name>
  }

  let working: Promise<number> | undefined

  async function lookUp(): Promise<void> {
    const { visitsAtOnce } = host
    try {
      for (let round = 0; round < (visitsAtOnce ? 1 : 6); round++)
        if (!(await fillGaps(system, visitsAtOnce))) return
    } catch (error) {
      console.error('Flugpost: looking up pictures failed.', error)
    }
  }

  async function work(): Promise<number> {
    const added = await refreshDue(system, host.visitsAtOnce)
    await lookUp()
    const users = await db.all<{ user_id: string }>(
      'SELECT DISTINCT user_id FROM subscriptions WHERE deleted = 0',
    )
    for (const { user_id: userId } of users) await workFor(forUser(system, userId))
    return added
  }

  return {
    system,
    call,
    /** Called on a timer by the host, about once a minute. Returns the number of new articles. */
    tick(): Promise<number> {
      working ??= work().finally(() => {
        working = undefined
      })
      return working
    },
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

/** The steps do not depend on each other: a failing AI service must not stop notifications or syncing. */
async function workFor(context: Context): Promise<void> {
  await quietly(context, 'ai', async () => {
    await readForPerson(context)
  })
  await quietly(context, 'summaries', () => writeDueSummaries(context))
  await quietly(context, 'news', () => announceNews(context))
  await quietly(context, 'notices', () => sendNotices(context))
  await quietly(context, 'files', () => saveFiles(context))
  await quietly(context, 'sync', () => syncIfDue(context))
}

interface Trouble {
  message: string
  until: number
}

/** After a failure, a step rests for ten minutes instead of failing every minute. */
async function quietly(context: Context, step: string, run: () => Promise<void>): Promise<void> {
  const { db, userId, now } = context
  const key = `device:trouble:${step}`
  const trouble = await readValue<Trouble | null>(db, userId, key)
  if (trouble && trouble.until > now()) return
  let next: Trouble | null = null
  try {
    await run()
  } catch (error) {
    next = {
      message: error instanceof UserError ? error.message : 'This failed for an unknown reason.',
      until: now() + 10 * 60_000,
    }
    if (!(error instanceof UserError)) console.error(`Flugpost: ${step} failed. ${error}`, error)
  }
  if (!next && !trouble) return
  const { sql, params } = writeValue(userId, key, next, now())
  await db.run(sql, params)
  context.changed(step === 'ai' || step === 'summaries' ? 'ai' : 'settings')
}

function problem(error: z.ZodError): string {
  const [issue] = error.issues
  if (!issue) return 'The input is not valid.'
  // Messages written for people end with a full stop. The others name a field for developers.
  return issue.path.length > 0 && !issue.message.endsWith('.')
    ? `${issue.path.join('.')}: ${issue.message}`
    : issue.message
}

/** Name, description and JSON schema of every command that an AI may use, for MCP. */
export const describeCommands = () =>
  Object.entries(registry())
    .filter(([name, { access }]) => !access && !name.startsWith('chat.'))
    .map(([name, { summary, effect, input }]) => ({
      name,
      summary,
      effect,
      schema: z.toJSONSchema(input, { io: 'input' }),
    }))
