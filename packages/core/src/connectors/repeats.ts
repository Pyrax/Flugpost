import { sha256 } from '../sha256.ts'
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

/** Whether this is the item: by its address and the note of the person. Without an address, an older one can have the same title. */
export function isSame(item: OutgoingItem, { title, text, time }: Entry): boolean {
  const all = bare(text)
  // Some places only have room for the beginning.
  const has = (part?: string) => all.includes(bare(part).slice(0, 300))
  if (!bare(title).startsWith(bare(item.title).slice(0, 80)) || !has(item.note)) return false
  if (item.url) return all.includes(bare(item.url))
  if (!time) return has(item.markdown)
  // The clock of the service may be a little behind.
  return new Date(time).getTime() > (item.publishedAt ?? Number.POSITIVE_INFINITY) - 600_000
}
