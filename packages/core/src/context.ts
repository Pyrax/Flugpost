import type { z } from 'zod'
import type { DeviceAi } from './ai/device.ts'
import type { CloudKind, Registration } from './clouds/types.ts'
import type { Db } from './db.ts'
import type { Http } from './http.ts'

/** What a device or server can do beyond the database and the network. Everything here is optional. */
export interface Host {
  kind: 'desktop' | 'phone' | 'server' | 'browser'
  /** For AI services, which stream their answers. The person chose these addresses, so they may be on their own network. */
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Reads and writes files below a folder the person chose. Paths use "/" and never leave that folder. */
  files?: {
    read(folder: string, path: string): Promise<string | undefined>
    write(folder: string, path: string, content: string): Promise<void>
    list(folder: string): Promise<string[]>
  }
  /**
   * Runs an AI program that is installed on this computer, such as Claude Code. The text goes to its input.
   * Hosts add `programLimits` to the environment.
   */
  runProgram?(program: string, args: string[], input: string): Promise<string>
  /** The AI that a phone brings along. Without a window there is none, because it only answers while the app is open. */
  deviceAi?: DeviceAi
  /** Some hosts allow only a few requests each time they wake up. This many feeds and this many pages are visited then. */
  visitsAtOnce?: number
  /** Pictures from here are shown although the address is on this computer. The demo brings its own. */
  pictures?: string
  /** The address under which people open this server. */
  url?: string
  /** The cloud storages that know this build, see docs/sync.md. */
  clouds?: Partial<Record<CloudKind, Registration>>
  sendMail?(to: string, mail: { subject: string; text: string; html: string }): Promise<void>
  /** Returns false when the browser has cancelled the subscription. */
  sendPush?(subscription: PushSubscription, payload: string): Promise<boolean>
}

/** Limits that these programs take from the environment and not as options. */
export const programLimits = {
  // Otherwise Claude Code reads the files that a text names with an @, also without any tools.
  CLAUDE_CODE_DISABLE_ATTACHMENTS: '1',
  // The rules of an agent come last, so they win over those the person gave to OpenCode.
  OPENCODE_CONFIG_CONTENT:
    '{"agent":{"flugpost":{"mode":"primary","prompt":"Follow the instructions in the message.","permission":{"*":"deny"}}}}',
  OPENCODE_PERMISSION: '{"*":"deny"}',
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
}

export interface PushSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** The engine without a person: used by everything that runs on a timer. */
export interface System {
  db: Db
  http: Http
  host: Host
  now(): number
  emit(event: EngineEvent): void
}

export interface Context extends System {
  userId: string
  role: Role
  /** The sign-in this call came with. Only servers have those. */
  sessionId?: string
  /** Tells open windows which data changed, so they can load it again. */
  changed(...topics: Topic[]): void
}

/** "owner" is the only person on a device, or an administrator on a server. */
export type Role = 'owner' | 'member'

export type Topic =
  | 'articles'
  | 'feeds'
  | 'settings'
  | 'rules'
  | 'notices'
  | 'summaries'
  | 'chats'
  | 'ai'
  | 'accounts'
  | 'connections'

/** Without a userId an event concerns everyone, such as new articles from a shared feed. */
export type EngineEvent =
  | {
      type: 'changed'
      topics: Topic[]
      userId?: string
      /** Which articles were marked how. Open lists take it over and stay as they are otherwise. */
      marks?: { ids: string[]; read?: boolean; bookmarked?: boolean }
    }
  /** The next words of an answer. One without words says that the answer begins. */
  | { type: 'chat'; chatId: string; messageId: string; text: string; userId: string }
  /**
   * The paragraphs of a translation that are finished so far, all of them each time. A new title stands above them, so
   * it has to be on the screen first.
   */
  | { type: 'translation'; articleId: string; title?: string; text: string; userId: string }
  /** How many feeds were visited, while someone waits for all of them. */
  | { type: 'refresh'; done: number; total: number; userId: string }

export const forUser = (
  system: System,
  userId: string,
  role: Role = 'member',
  sessionId?: string,
): Context => ({
  ...system,
  userId,
  role,
  sessionId,
  changed: (...topics) => system.emit({ type: 'changed', topics, userId }),
})

/**
 * Everything Flugpost can do is a command. The interfaces, the HTTP API, MCP and the AI chat all use the same list,
 * so a new command is available everywhere at once.
 */
export interface Command<Input extends z.ZodType = z.ZodType, Output = unknown> {
  summary: string
  /**
   * read: changes nothing. write: can be undone. danger: deletes something, so plugins cannot use it. An AI needs a
   * person's yes for the last two, see ai/permission.ts.
   */
  effect: 'read' | 'write' | 'danger'
  /** person: only through an interface, never offered to an AI or a plugin. owner: also needs that role. */
  access?: 'person' | 'owner'
  /**
   * The field that can hold an address of any website. Whoever chooses that address can carry data away in it, so an AI
   * needs a yes for it and a plugin has to say so.
   */
  opens?: string
  input: Input
  /** Throws what can be known before it runs, so that an AI asks nobody for a yes to something that then fails. */
  check?(context: Context, input: z.output<Input>): Promise<unknown>
  run(context: Context, input: z.output<Input>): Promise<Output>
}

export const command = <Input extends z.ZodType, Output>(definition: Command<Input, Output>) =>
  definition

/** An error whose message is written for the person using the app. */
export class UserError extends Error {
  readonly status: number
  constructor(message: string, status = 400) {
    super(message)
    this.name = 'UserError'
    this.status = status
  }
}
