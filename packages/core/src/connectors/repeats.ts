import { sha256 } from '../sha256.ts'
import { asHtml } from './formats.ts'
import type { OutgoingItem } from './types.ts'

/**
 * When an answer gets lost, nobody knows whether something arrived, so it is sent again. To keep it from being there
 * twice, a service recognizes it by its id, or the connector looks for it first.
 */

/** 32 digits from 0 to f, always the same ones for the same words. */
export const deliveryOf = (...words: string[]): string =>
  Array.from(sha256(new TextEncoder().encode(words.join(' '))).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')

/** The same as a UUID. Services ask for version 4, which stands in two of the digits. */
export const uuidOf = (delivery: string) =>
  delivery.replace(/^(.{8})(.{4}).(.{3}).(.{3})/, '$1-$2-4$3-a$4-')

/** Only letters and digits, because every service writes and escapes the signs between them in its own way. */
const bare = (text: string | null | undefined) =>
  (text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&(?:amp|quot|nbsp|#\d+);/g, '')
    .replace(/<\/?\w+ ?\/?>/g, '')
    .replace(/[\s\p{P}$+<=>^`|~\u200b]+/gu, '')

/** What a service shows of something that is there already. */
interface Entry {
  title: string | null | undefined
  text: string | null | undefined
  /** When it was made there. */
  time?: string | number
}

/** Whether an address stands somewhere as a whole, and not only as the start of a longer one. */
function leadsTo(text: string, url: string): boolean {
  const asIs = (part: string) =>
    part
      .replace(/&amp;/g, '&')
      .replace(/&gt;/g, '>')
      .replace(/&#39;|%27/g, "'")
      .replaceAll('\\', '')
  return asIs(text)
    .split(asIs(url))
    .slice(1)
    .some((rest) => /^(?![^\s"<>]*[\p{L}\p{N}])/u.test(rest))
}

/** Whether a text is part of another one, as Markdown or as HTML. Some places only have room for its beginning. */
function has(all: string, part = '', length = 300): boolean {
  // A service can put tags of its own around a word, such as a link around #solar.
  const words = (html: string) => bare(html.replace(/<[^<>]*>/g, ''))
  const texts = [bare(all), words(all)]
  const starts = [bare(part), words(asHtml(part))].filter(Boolean)
  const isThere = (start: string) => texts.some((text) => text.includes(start.slice(0, length)))
  return starts.length === 0 || starts.some(isThere)
}

/**
 * Whether this is the item: by its address and the note of the person. Without an address, an older one can have the same
 * title, as every email of a newsletter does, so its text has to begin in the same way.
 */
export function isSame(item: OutgoingItem, { title, text, time }: Entry): boolean {
  const { url, note, markdown, kind, publishedAt = Number.POSITIVE_INFINITY } = item
  const all = text ?? ''
  if (!bare(title).startsWith(bare(item.title).slice(0, 80)) || !has(all, note)) return false
  if (url) return leadsTo(all, url)
  // The clock of the service may be a little behind.
  if (time && new Date(time).getTime() <= publishedAt - 600_000) return false
  const length = time ? 40 : 300
  // Some places only get the short text of an article.
  return (
    has(all, markdown, length) || (kind !== 'summary' && has(all, item.text || markdown, length))
  )
}
