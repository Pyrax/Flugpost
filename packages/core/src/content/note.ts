import { hasDense } from './dense.ts'
import { fromMarkdown } from './markdown.ts'
import { excerpt, toText } from './text.ts'

/** The words of a note as one line, without the signs of Markdown. A point stands for the end of a line. */
const inOneLine = (note: string) =>
  toText(fromMarkdown(note))
    .replace(/(?<=\p{P})\n/gu, ' ')
    .replaceAll('\n', ' · ')

/** How a note begins, for a list. */
export const noteLine = (note: string): string => excerpt(inOneLine(note.slice(0, 2000)), 240)

/** What an article shows as soon as it has this note. */
export const noted = (text: string) => ({
  note: text !== '',
  noteText: text,
  noteLine: noteLine(text),
  isNoteJoined: false,
})

/** As the index of the search sees a word. */
const bare = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Where these words follow each other, the last one maybe only begun. */
function placeOf(sought: string, text: string): number {
  const words = sought.match(/[\p{L}\p{N}]+/gu)?.map(bare) ?? []
  // Without letters or without spaces, the search looks for the signs as they are.
  if (words.length === 0 || hasDense(sought))
    return text.toLowerCase().indexOf(sought.toLowerCase())
  const all = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map(({ 0: word, index }) => ({
    word: bare(word),
    index,
  }))
  const last = words.length - 1
  const found = all.find((_, at) =>
    words.every((word, step) => {
      const own = all[at + step]?.word
      return step === last ? own?.startsWith(word) : own === word
    }),
  )
  return found?.index ?? -1
}

/** The place in a note where one of these words stands, or nothing. Two lines on a phone have to show it. */
export function noteAround(note: string, words: string[]): string | undefined {
  const isThere = (text: string) => words.map((word) => placeOf(word, text)).filter((at) => at >= 0)
  if (isThere(note).length === 0) return undefined
  const text = inOneLine(note)
  // Nowhere, when it is only in the address of a link.
  const at = Math.min(...isThere(text))
  if (at < 40 || at === Number.POSITIVE_INFINITY) return noteLine(note)
  return `… ${excerpt(text.slice(text.indexOf(' ', at - 24) + 1), 240)}`
}
