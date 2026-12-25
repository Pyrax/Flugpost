import { z } from 'zod'
import { wholeArticle } from '../commands/whole.ts'
import { breakAt } from '../content/text.ts'
import type { Command } from '../context.ts'
import { sizeFor } from './rewrite.ts'

/** How much the assistant gets at once. */
export interface Room {
  /** Of one article. Japanese and Chinese need far fewer characters for a word, but not less room. */
  words: number
  characters: number
  /** Characters of all messages of a chat together. */
  chat: number
  /** The same while the assistant still looks things up for an answer. */
  round: number
}

/**
 * Nearly every article fits as a whole, three of the longest into a chat, and all parts of one with 300,000 characters
 * into the work on one answer. A quarter of it keeps Ollama below 65,536 tokens, see ollama.ts.
 */
export const roomOf = (divider: number): Room => ({
  words: 12_000 / divider,
  characters: 60_000 / divider,
  chat: 200_000 / divider,
  round: 320_000 / divider,
})

/** Where the assistant reads, and with how much room. */
export interface Reading {
  room: Room
  from?: number
}

/** The same share of the room for a text in any language. */
export const sizeIn = ({ words, characters }: Room, text: string, share = 1): number =>
  sizeFor(text, words * share, characters * share)

/**
 * As much of a text as there is room for. Without a word about the rest, the assistant would take it for the whole one.
 * The next part begins right behind it.
 */
export function partOf(
  text: string,
  { room, from = 0 }: Reading,
  command = 'articles.get, the same id',
): string {
  const size = sizeIn(room, text)
  if (from === 0 && text.length <= size) return text
  const end = from + endIn(text.slice(from), size)
  const part = text.slice(from, end).trim()
  if (end >= text.length) return `${part}\n\n(This is the end of it.)`
  const percent = Math.floor((end / text.length) * 100)
  return `${part}\n\n(It goes on: up to here, this is ${percent} % of its ${text.length} characters. Read on with ${command} and from: ${end}. Do that by yourself, before you answer, when the question is about all of it or the answer is not here.)`
}

/** Behind the last paragraph or sentence that fits, unless most of the room would stay empty then. */
function endIn(text: string, size: number): number {
  if (text.length <= size) return text.length
  const ends = [text.lastIndexOf('\n', size), text.lastIndexOf('. ', size - 1) + 1]
  return ends.find((end) => end > size / 2) ?? breakAt(text, size)
}

const from = z
  .number()
  .int()
  .min(0)
  .optional()
  .describe('Where to go on in a long text, as the end of the part before says')

/** What returns the text of an article. Other programs get it as a whole, the assistant in parts if it has to. */
const texts: Record<string, Partial<Pick<Command, 'summary' | 'run'>>> = {
  'articles.get': {
    summary:
      'Read one article with its whole text, also when its feed sent only the beginning. A very long one comes in parts, and the end of each says how to go on.',
    run: (context, input) => wholeArticle(context, (input as { id: string }).id),
  },
  'articles.versions': {},
  'markdown.get': {},
}

/** A command the way the assistant uses it. */
export function inParts(name: string, command: Command): Command {
  const own = texts[name]
  return own && command.input instanceof z.ZodObject
    ? { ...command, ...own, input: command.input.extend({ from }) }
    : command
}
