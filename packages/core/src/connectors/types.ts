import type { FileLog, MarkdownFile } from '../careful.ts'
import type { Context } from '../context.ts'
import type { HttpOptions } from '../http.ts'

/** What a connector gets: an article or summary that was saved, or a message such as an alert. */
export interface Item {
  id: string
  kind: 'article' | 'summary' | 'alert' | 'news'
  title: string
  url: string | null
  /** One or two sentences without formatting. */
  text: string
  /** Everything there is, as Markdown without properties at the top. */
  markdown: string
  /** Says what the AI wrote here, so that nobody takes its words for those of the outlet. */
  ai?: string
  originalTitle?: string
  tags: string[]
  /** What the person wrote about it. */
  note?: string
  outlet?: string
  author?: string | null
  image?: string | null
  publishedAt?: number
  /** Where a file with this item belongs, and its content with properties at the top. */
  file?: MarkdownFile
}

/** An item on its way to one connection. */
export interface OutgoingItem extends Item {
  /**
   * Stays the same for every try, so that a service recognizes what it has already. It is another one for a new note, and
   * each time a person sends something themselves.
   */
  delivery: string
}

export interface Field {
  id: string
  label: string
  /** Shown as dots and never given out again. */
  secret?: boolean
  /** Readable while someone types it, but never given out again either: who knows the address can use it. */
  isPrivate?: boolean
  optional?: boolean
  placeholder?: string
  /** Filled in at the start. */
  value?: string
  /** Has room for more than one line. */
  isLong?: boolean
}

/** Fields that many services have, some with another label. */
export const key: Field = { id: 'key', label: 'Key', secret: true }
export const webhook: Field = { id: 'url', label: 'Webhook address', secret: true }

export type Values = Record<string, string>

export const groups = {
  later: 'Read later and bookmarks',
  notes: 'Notes and files',
  tables: 'Tables',
  chat: 'Chats',
  push: 'Notifications',
  work: 'Tasks and issues',
  security: 'Security teams',
  social: 'Social networks',
  more: 'Automation',
}

/**
 * Another service that can receive things from Flugpost. Everything about it is in one object: what the person has to
 * enter, where they find it, and how one item is sent.
 */
export interface Connector {
  id: string
  name: string
  group: keyof typeof groups
  /** How to get what the fields ask for, in one or two sentences. */
  help: string
  /** The page where the person finds or creates the key. */
  link?: string
  fields: Field[]
  /** What makes sense to send there on its own. The person can change it. */
  suggests: Partial<Sends>
  /** What it can take at all, when that is less than usual for its group. */
  takes?: (keyof Sends)[]
  /** True when sending an item again replaces the old one instead of adding a second. */
  updates?: boolean
  /** It can only change what it knows the id of. Without the id, it would add the same address a second time. */
  addsTwice?: boolean
  /** Some hosts cannot do everything, such as sending e-mail. */
  isAvailable?(context: Context): boolean
  /** Completes what the person entered, for example by looking up an id. */
  prepare?(context: Context, values: Values): Promise<Values>
  /** Finds out whether the key works where a test message would be seen by others. */
  check?(context: Context, values: Values): Promise<void>
  /** The log remembers under which name an item was saved there, for services that keep files or documents. */
  send(context: Context, values: Values, item: OutgoingItem, log: FileLog): Promise<void>
  /**
   * Looks whether an item is there already, before another try. For services that do not recognize what comes twice. Of
   * those that update, it gives the id, so that a note can be changed there. When it fails, the item is sent again.
   */
  find?(context: Context, values: Values, item: OutgoingItem): Promise<unknown>
}

/** A connector in the list of its group. */
export type Listed = Omit<Connector, 'group' | 'suggests'> & Partial<Pick<Connector, 'suggests'>>

/** All connectors of one group. What it suggests counts for each that does not say it for itself. */
export const inGroup = (
  shared: Pick<Connector, 'group' | 'suggests'>,
  list: Listed[],
): Connector[] => list.map((connector) => ({ ...shared, ...connector }))

/** What a connector can take on its own. News are messages, so they only fit where people look at messages. */
export const takesOf = ({ takes, group }: Pick<Connector, 'takes' | 'group'>): (keyof Sends)[] =>
  takes ??
  (group === 'chat' || group === 'push' || group === 'more'
    ? ['bookmarks', 'summaries', 'alerts', 'news']
    : group === 'later' || group === 'social'
      ? ['bookmarks', 'alerts']
      : ['bookmarks', 'summaries', 'alerts'])

/** Whether a note arrives that was written after the article. */
export const takesLateNotes = ({ updates, group }: Pick<Connector, 'updates' | 'group'>) =>
  Boolean(updates) || group === 'notes'

/** Most places to read later only save addresses. */
export const savesLinks = (connector: Connector) =>
  connector.group === 'later' && !takesOf(connector).includes('summaries')

/** Chats and phones wake people up. Everything else can work at night. */
export const isLoud = ({ group }: Pick<Connector, 'group'>) => group === 'chat' || group === 'push'

/** Opens the addresses in a message by itself, for a preview. */
export const showsPreviews = ({ group }: Pick<Connector, 'group'>) =>
  isLoud({ group }) || group === 'social'

/** What a connection gets without being asked each time. */
export interface Sends {
  bookmarks: boolean
  summaries: boolean
  alerts: boolean
  news: boolean
}

/** A request with either JSON, a form or a body of its own. */
export interface Request extends Pick<HttpOptions, 'method' | 'headers' | 'body' | 'timeout'> {
  json?: unknown
  form?: Record<string, string>
  /** Refusals that are an answer here, such as 404 for something that was deleted there. */
  expects?: number | number[]
}
