import type { z } from 'zod'
import type { DeviceAi } from './ai/device.ts'
import type { CloudKind, Registration } from './clouds/types.ts'
import type { noted } from './content/note.ts'
import type { Db } from './db.ts'
import type { Hub } from './feed/hub.ts'
import type { Http } from './http.ts'
import type { Wire } from './mail/wire.ts'
import type { Stop } from './stop.ts'

/** What a device or server can do beyond the database and the network. Everything here is optional. */
export interface Host {
  kind: 'desktop' | 'phone' | 'server' | 'browser' | 'demo'
  /** For AI services, which stream their answers. The person chose these addresses, so they may be on their own network. */
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Reads and writes files below a folder the person chose. Paths use "/" and never leave that folder. */
  files?: {
    read(folder: string, path: string): Promise<string | undefined>
    write(folder: string, path: string, content: string): Promise<void>
    /** Only where devices can meet in a folder. */
    remove?(folder: string, path: string): Promise<void>
    list(folder: string): Promise<string[]>
  }
  /**
   * Runs an AI program that is installed on this computer, such as Claude Code. The text goes to its input.
   * Hosts add `programLimits` to the environment.
   */
  runProgram?(program: string, args: string[], input: string): Promise<string>
  /** Windows takes no line breaks in the arguments of some programs, and in all others only short texts. */
  hasShortArguments?: boolean
  /** The AI that a phone brings along. Without a window there is none, because it only answers while the app is open. */
  deviceAi?: DeviceAi
  /** Some hosts allow only a few requests each time they wake up. This many feeds and this many pages are visited then. */
  visitsAtOnce?: number
  /** A phone wakes the app only now and then, and ends it after some minutes, see `work` in engine.ts. */
  wakesRarely?: boolean
  /**
   * Whether nobody has seen the app at some moment since this time. Android then takes the network away from it and
   * puts it to sleep, so a website that gave no answer is not to blame.
   */
  wasAway?(since: number): Promise<boolean>
  /**
   * Whether loading costs no mobile data right now. Only the apps on a phone tell it. While they do not know it, they say
   * yes, because nothing may wait for a Wi-Fi that nobody would notice.
   */
  isOnWifi?(): Promise<boolean>
  /** Pictures from here are shown although the address is on this computer. The demo brings its own. */
  pictures?: string
  /** The address under which people open this server. */
  url?: string
  /** The cloud storages that know this build, see docs/sync.md. */
  clouds?: Partial<Record<CloudKind, Registration>>
  /**
   * Opens a connection to a mail server that is encrypted from the first byte. The host makes sure that it is really this
   * server. A page in a browser has no such connections.
   */
  openMail?(server: { host: string; port: number }): Promise<Wire>
  /** Asks a hub to tell this server about news of a feed. Only a server with a public address can be told. */
  askHub?(feedId: string, hub: Hub): Promise<void>
  sendMail?(to: string, mail: Mail): Promise<void>
  /** Returns false when the browser or the phone has cancelled the subscription, and throws when it did not arrive. */
  sendPush?(subscription: PushSubscription, payload: string, isUrgent?: boolean): Promise<boolean>
  /** On a phone: lets a server tell it something while the app is closed, see Push.kt in apps/desktop. */
  push?: {
    /** Signs up with the push service of the phone. It takes messages only from the server with this public key. */
    start(key: string): Promise<PushAddress>
    /** Push services give out another address now and then. */
    current(): Promise<PushAddress | undefined>
    stop(): Promise<void>
  }
}

export interface Mail {
  /** Becomes the Message-ID. Many mailboxes show what comes twice with the same one only once. */
  id: string
  subject: string
  text: string
  html: string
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

export interface PushAddress extends PushSubscription {
  /** Who passes the messages on, such as Google or ntfy. */
  service: string
}

/** Whether the database takes anything new, see room.ts. */
export interface Room {
  stop(): Stop | undefined
  /** Tries to store something after it was full, unless somebody did that during the `pause`. Fails when it still is. */
  tryAgain(pause?: number): Promise<void>
}

/** The engine without a person: used by everything that runs on a timer. */
export interface System {
  db: Db
  room: Room
  http: Http
  host: Host
  now(): number
  emit(event: EngineEvent): void
  /** Set while the app works by itself instead of for someone who waits, see wifi.ts. */
  isUnasked?: boolean
}

export interface Context extends System {
  userId: string
  role: Role
  /** The sign-in this call came with. Only servers have those. */
  sessionId?: string
  /** Whose look the settings are about, when it is not the one of this device. Empty for the one that all share. */
  look?: string
  /** Set while a command runs for an AI, a plugin or a script instead of the person, see mail/privacy.ts. */
  isForOthers?: boolean
  /** Tells open windows which data changed, so they can load it again. */
  changed(...topics: Topic[]): void
}

/** "owner" is the only person on a device, or an administrator on a server. */
export type Role = 'owner' | 'member'

export type Topic =
  | 'articles'
  /** A feed sends an article in another form, such as with another counter. Nobody has to hear of that but who reads it. */
  | 'texts'
  /** Which articles belong into the lists, or in which order, because someone chose something else. */
  | 'lists'
  /** Which folders the front page takes its articles from. */
  | 'home'
  | 'feeds'
  | 'settings'
  | 'rules'
  | 'notices'
  | 'summaries'
  | 'chats'
  | 'ai'
  | 'accounts'
  | 'connections'
  /** Whether anything new can be kept. */
  | 'storage'

/** Without a userId an event concerns everyone, such as new articles from a shared feed. */
export type EngineEvent =
  | {
      type: 'changed'
      topics: Topic[]
      userId?: string
      /** Which articles were marked how. Open lists take it over and stay as they are otherwise. */
      marks?: {
        ids: string[]
        read?: boolean
        bookmarked?: boolean
      } & Partial<ReturnType<typeof noted>>
      /** What a filter hides since a moment ago. It leaves the open lists, and everything else in them stays. */
      hidden?: string[]
    }
  /**
   * The next words of an answer. One without words says that the answer begins, and one without a message that the
   * question is stored.
   */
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

/** What someone sent for a command, or an error that says what is wrong with it. */
export function readInput({ input }: Command, sent: unknown): unknown {
  const { success, data, error } = input.safeParse(sent ?? {})
  if (success) return data
  throw new UserError(problem(error))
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
