import type { Node } from './nodes.ts'
import { breaking, countWords, toText } from './text.ts'
import { continueTeaser, teaserWords } from './whole.ts'

interface Line {
  text: string
  /** How many of its characters are a link. */
  linked: number
}

function linesOf(nodes: Node[]): Line[] {
  const lines: Line[] = []
  let line: Line = { text: '', linked: 0 }
  const end = () => {
    lines.push(line)
    line = { text: '', linked: 0 }
  }
  const walk = (node: Node, isLink: boolean) => {
    if (typeof node === 'string') {
      line.text += node
      if (isLink) line.linked += node.length
      return
    }
    for (const child of node.children) walk(child, isLink || node.tag === 'a')
    if (breaking.has(node.tag)) end()
  }
  for (const node of nodes) walk(node, false)
  end()
  return lines
}

const wordsOf = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

let known: Set<string> | undefined

/** Months, days of the week, and words such as "yesterday" or "ago", in the languages of most feeds. */
function isAboutTime(word: string): boolean {
  known ??= new Set(
    ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl'].flatMap((language) => {
      const names = (['long', 'short'] as const).flatMap((width) => {
        const format = new Intl.DateTimeFormat(language, {
          weekday: width,
          month: width,
          timeZone: 'UTC',
        })
        // The first twelve days of January have every day of the week.
        return Array.from({ length: 12 }, (_, index) => [
          format.format(Date.UTC(2024, 0, index + 1)),
          format.format(Date.UTC(2024, index, 1)),
        ]).flat()
      })
      const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
      const spans = (['minute', 'hour', 'day', 'week'] as const).flatMap((unit) =>
        [-2, -1, 0].map((value) => relative.format(value, unit)),
      )
      return wordsOf([...names, ...spans].join(' '))
    }),
  )
  return known.has(word) || /\p{N}/u.test(word)
}

/** "Updated: …" and even a sentence such as "This article was last updated on …" only say when. */
const stamp =
  /updated|aktualisiert|mis à jour|actualizado|aggiornato|bijgewerkt|atualizado|published|veröffentlicht|publié/i

/**
 * The letters of a line in which only an edit makes a difference. A few words around a number are a date, a counter or
 * a reading time, so there the number does not count. In a sentence it does: "12 injured" may become "15 injured".
 * A line that is mostly a link leads to another article, and that changes with every visit.
 */
function gistOfLine({ text, linked }: Line): string {
  const words = wordsOf(text)
  if (linked > text.trim().length / 2 && words.length < 20) return ''
  const own = words.filter((word) => !isAboutTime(word))
  const count = countWords(own.join(' '))
  // "3 comments" and "Updated: 24 December" may also come and go as a whole.
  if ((count < 3 && own.length < words.length) || (count < 5 && stamp.test(text))) return ''
  return (count < 6 || (count < 12 && stamp.test(text)) ? own : words).join('')
}

const gistOf = (nodes: Node[]) => linesOf(nodes).map(gistOfLine).join('')

export const isOtherTitle = (before: string, after: string) =>
  wordsOf(before).join('') !== wordsOf(after).join('')

/** Whether someone changed what the text says. A feed that sends only the beginning from now on changed nothing. */
export function isOtherText(before: Node[], after: Node[]): boolean {
  if (gistOf(before) === gistOf(after)) return false
  const isCut =
    countWords(toText(after)) < teaserWords &&
    countWords(toText(before)) >= teaserWords &&
    continueTeaser(after, before).goesOn
  return !isCut
}
