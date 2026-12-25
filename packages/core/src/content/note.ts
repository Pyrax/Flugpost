import { hasDense } from './dense.ts'
import { fromMarkdown } from './markdown.ts'
import { excerpt, toText } from './text.ts'

/**
 * Whoever writes below the last line means a new one, but Markdown would go on in the same line. Two spaces before the
 * end keep them apart. Code shows its lines anyway.
 */
export const withLines = (note: string): string =>
  note.replace(
    /(`{3,}|~{3,})[\s\S]*?(?:\1|$)|(?<=\S[ \t]*)\n(?=[ \t]*\S)/g,
    (found, isCode: string | undefined) => (isCode ? found : '  \n'),
  )

/** The words of a note as one line, without the signs of Markdown. A point stands for the end of a line. */
const inOneLine = (note: string) =>
  toText(fromMarkdown(withLines(note)))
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

/** The index of the search knows only letters and digits, so C++, C# and emoji are looked up in the text itself. */
export const hasSigns = (text: string) => /[\p{L}\p{N}][+#]/u.test(text)

/** As that index sees a word. */
const bare = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** What a search looks for: words that follow each other, the last one maybe only begun. */
export interface Sought {
  text: string
  isUnfinished: boolean
}

/** Where that stands in a text, or -1. */
function placeOf({ text: sought, isUnfinished }: Sought, text: string): number {
  const words = sought.match(/[\p{L}\p{N}]+/gu)?.map(bare) ?? []
  // Without letters, without spaces or in C++, the search looks for the signs as they are.
  if (words.length === 0 || hasDense(sought) || hasSigns(sought))
    return text.toLowerCase().indexOf(sought.toLowerCase())
  const all = [...text.matchAll(/[\p{L}\p{N}]+/gu)].map(({ 0: word, index }) => ({
    word: bare(word),
    index,
  }))
  const last = words.length - 1
  const found = all.find((_, at) =>
    words.every((word, step) => {
      const own = all[at + step]?.word
      return isUnfinished && step === last ? own?.startsWith(word) : own === word
    }),
  )
  return found?.index ?? -1
}

/** The place in a note where one of these words stands, or nothing. Two lines on a phone have to show it. */
export function noteAround(note: string, words: Sought[]): string | undefined {
  const isThere = (text: string) => words.map((word) => placeOf(word, text)).filter((at) => at >= 0)
  if (isThere(note).length === 0) return undefined
  const text = inOneLine(note)
  // Nowhere, when it is only in the address of a link.
  const at = Math.min(...isThere(text))
  if (at < 40 || at === Number.POSITIVE_INFINITY) return noteLine(note)
  const space = text.indexOf(' ', at - 24)
  return `… ${excerpt(text.slice(space < 0 || space > at ? at : space + 1), 240)}`
}
