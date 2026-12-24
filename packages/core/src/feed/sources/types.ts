import { UserError } from '../../context.ts'
import type { Http } from '../../http.ts'

export const sourceGroups = [
  'News and blogs',
  'Video and audio',
  'Social',
  'Development',
  'Security',
  'Science',
  'Leisure',
] as const

/** What a search inside a service found. */
export interface SourceHit {
  url: string
  title: string
  about?: string
}

/**
 * A service whose feeds are known. Typing a name is enough: nobody has to look for the address of a feed.
 * A new service is one entry in the list below.
 */
export interface FeedSource {
  id: string
  name: string
  group: (typeof sourceGroups)[number]
  about: string
  /** Names the field. */
  label: string
  /** A real one, shown in the empty field and used to check that the service still works. */
  example: string
  /**
   * The first pattern that matches what was typed decides about the address: `$1` stands for the first group.
   * `$language` and `$country` are filled in too.
   */
  rules?: [pattern: RegExp, address: string][]
  /** Writes what was typed the way the service does. */
  prepare?(text: string): string
  /** Pasted links to these hosts are understood in every field for addresses. */
  host?: RegExp
  /** What people write for a place in this service, such as r/linux. Understood everywhere too. */
  short?: RegExp
  /** For links to anything else at this service: what to look for in the page, and the address it leads to. */
  inside?: [pattern: RegExp, address: string]
  /** Sent along when a page of the service is read. */
  headers?: Record<string, string>
  /** For services that need a search to find the address. It is asked when no rule fits. */
  search?(text: string, http: Http, language?: string): Promise<SourceHit[]>
  /** The service switched its feeds off. It is no longer offered, and links to it get this answer. */
  gone?: string
  /** What the answer 403 means here, when it does not mean that this server is blocked. */
  refused?: string
  /** What a person should know before. */
  note?: string
  /** Shown before someone asks for all of them. */
  isPopular?: boolean
}

export const json = async <T>(http: Http, url: string): Promise<T> => {
  const response = await http(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new UserError('The service did not answer. Try again later.')
  return JSON.parse(response.text) as T
}
export const encode = encodeURIComponent

export const safelyDecoded = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export const anything = /^(.+)$/s
