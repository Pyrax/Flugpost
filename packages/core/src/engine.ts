import { z } from 'zod'
import { articleCommands } from './commands/articles.ts'
import { feedCommands } from './commands/feeds.ts'
import { personalCommands } from './commands/personal.ts'
import { type Command, type Context, type Topic, UserError } from './context.ts'
import type { Db } from './db.ts'
import type { Http } from './http.ts'
import { prune, refreshDue } from './refresh.ts'
import { migrate } from './schema.ts'

export const commands = { ...articleCommands, ...feedCommands, ...personalCommands }

export type Commands = typeof commands
export type CommandName = keyof Commands
export type Input<Name extends CommandName> = z.input<Commands[Name]['input']>
export type Output<Name extends CommandName> = Awaited<ReturnType<Commands[Name]['run']>>

/** How interfaces talk to the engine, whether it runs in the same process or behind HTTP. */
export interface Client {
  call<Name extends CommandName>(name: Name, input: Input<Name>): Promise<Output<Name>>
  /** Reports what changed. Returns a function that stops the reports. */
  subscribe(listener: (topics: Topic[]) => void): () => void
}

export interface EngineOptions {
  db: Db
  http: Http
  now?: () => number
}

export type Engine = Awaited<ReturnType<typeof createEngine>>

export async function createEngine({ db, http, now = Date.now }: EngineOptions) {
  await migrate(db)
  const listeners = new Set<(topics: Topic[], userId?: string) => void>()
  const report = (topics: Topic[], userId?: string) => {
    for (const listener of listeners) listener(topics, userId)
  }
  const system = { db, http, now, changed: (...topics: Topic[]) => report(topics) }

  async function call<Name extends CommandName>(userId: string, name: Name, input: unknown): Promise<Output<Name>> {
    const definition = commands[name] as Command | undefined
    if (!definition) throw new UserError(`Unknown command: ${name}`, 404)
    const parsed = definition.input.safeParse(input ?? {})
    if (!parsed.success) throw new UserError(problem(parsed.error))
    const context: Context = { ...system, userId, changed: (...topics) => report(topics, userId) }
    return (await definition.run(context, parsed.data)) as Output<Name>
  }

  return {
    call,
    /** Called on a timer by the host. Returns the number of new articles. */
    async tick(limit?: number) {
      return refreshDue(system, limit)
    },
    prune: () => prune(system),
    /** Reports without a userId concern everyone, such as new articles from a shared feed. */
    subscribe(listener: (topics: Topic[], userId?: string) => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    client(userId: string): Client {
      return {
        call: (name, input) => call(userId, name, input),
        subscribe(listener) {
          const wrapped = (topics: Topic[], target?: string) => {
            if (!target || target === userId) listener(topics)
          }
          listeners.add(wrapped)
          return () => {
            listeners.delete(wrapped)
          }
        },
      }
    },
  }
}

function problem(error: z.ZodError): string {
  const [issue] = error.issues
  if (!issue) return 'The input is not valid.'
  return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message
}

/** Name, description and JSON schema of every command, for MCP and AI chats. */
export const describeCommands = () =>
  (Object.entries(commands) as [CommandName, Command][]).map(([name, { summary, effect, input }]) => ({
    name,
    summary,
    effect,
    schema: z.toJSONSchema(input, { io: 'input' }),
  }))
