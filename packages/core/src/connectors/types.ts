import type { Context } from '../context.ts'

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
  tags: string[]
  /** What the person wrote about it. */
  note?: string
  outlet?: string
  author?: string | null
  image?: string | null
  publishedAt?: number
  /** Where a file with this item belongs, and its content with properties at the top. */
  file?: { path: string; content: string }
}

export interface Field {
  id: string
  label: string
  /** Shown as dots and never given out again. */
  secret?: boolean
  optional?: boolean
  placeholder?: string
  /** Filled in at the start. */
  value?: string
  /** Has room for more than one line. */
  isLong?: boolean
}

export type Values = Record<string, string>

export const groups = {
  later: 'Read later and bookmarks',
  notes: 'Notes and files',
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
  /** True when sending an item again replaces the old one instead of adding a second. */
  updates?: boolean
  /** Some hosts cannot do everything, such as sending e-mail. */
  isAvailable?(context: Context): boolean
  /** Completes what the person entered, for example by looking up an id. */
  prepare?(context: Context, values: Values): Promise<Values>
  send(context: Context, values: Values, item: Item): Promise<void>
}

/** What a connection gets without being asked each time. */
export interface Sends {
  bookmarks: boolean
  summaries: boolean
  alerts: boolean
  news: boolean
}

/** Address, headers and body of a request, with either JSON or a form. */
export interface Request {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH'
  headers?: Record<string, string>
  json?: unknown
  form?: Record<string, string>
  body?: string
}
