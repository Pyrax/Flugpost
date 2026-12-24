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

/** Chinese, Japanese and Thai have no spaces, so there a number is a word of its own. */
const dense =
  '(?=\\p{L})[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}ー]'
const word = new RegExp(`(?:${dense})+|(?:(?!${dense})[\\p{L}\\p{N}])+`, 'gu')
const wordsOf = (text: string) => text.normalize('NFKC').toLowerCase().match(word) ?? []

const hasNumber = (text: string) => /\p{N}/u.test(text)

let known: Set<string> | undefined

/** Months, days of the week, and words such as "yesterday" or "ago", in the languages of most feeds. */
function isAboutTime(word: string): boolean {
  known ??= new Set(
    ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ja', 'zh'].flatMap((language) => {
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
  return known.has(word) || hasNumber(word)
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
  const isStamp = stamp.test(text)
  // "3 comments" and "Updated: 24 December" may also come and go as a whole.
  if (own.length < words.length && count < (isStamp ? 5 : 3)) return ''
  if (isStamp && !/\p{L}/u.test(text.replace(stamp, ''))) return ''
  return (count < (isStamp ? 12 : 6) ? own : words).join('')
}

const lettersOf = (lines: Line[]) => lines.map(gistOfLine).join('')

/** Two texts with the same one differ only in what is no edit. */
export const gistOf = (nodes: Node[]) => lettersOf(linesOf(nodes))

/**
 * The same for a title. The lists of some websites have "2 hours ago" or a date before or after it. Any other number
 * may be what the title is about.
 */
export function gistOfTitle(title: string): string {
  const words = wordsOf(title)
  const first = words.findIndex((word) => !isAboutTime(word))
  const last = words.findLastIndex((word) => !isAboutTime(word))
  if (first < 0) return ''
  const isTime = (part: string[]) => part.some(hasNumber) && !part.every(hasNumber)
  const [start, end] = [words.slice(0, first), words.slice(last + 1)]
  return [
    ...(isTime(start) ? [] : start),
    ...words.slice(first, last + 1),
    ...(isTime(end) ? [] : end),
  ].join('')
}

export const isOtherTitle = (before: string, after: string) =>
  gistOfTitle(before) !== gistOfTitle(after)

/** Whether a text stops with a sign or a link that promises more. */
function isOpen(nodes: Node[]): boolean {
  const { text, linked } = linesOf(nodes).findLast((line) => line.text.trim()) ?? {
    text: '',
    linked: 0,
  }
  return /(…|\.{3})[\])]?\s*$/.test(text) || linked > text.trim().length / 2
}

/** Whether only the beginning is left. An article that became a little shorter was edited. */
export function isCut(before: Node[], after: Node[]): boolean {
  const [was, is] = [countWords(toText(before)), countWords(toText(after))]
  return (
    was >= teaserWords &&
    is < teaserWords &&
    (is < was / 2 || (isOpen(after) && !isOpen(before))) &&
    continueTeaser(after, before).goesOn
  )
}

/** Whether someone changed what the text says. A feed that sends only the beginning from now on changed nothing. */
export function isOtherText(before: Node[], after: Node[]): boolean {
  const [a, b] = [linesOf(before), linesOf(after)]
  const isSame = (x?: Line, y?: Line) => x?.text === y?.text && x?.linked === y?.linked
  // Most lines are as they were, and nobody has to look at their words.
  const most = Math.min(a.length, b.length)
  let start = 0
  while (start < most && isSame(a[start], b[start])) start++
  let end = 0
  while (end < most - start && isSame(a.at(-1 - end), b.at(-1 - end))) end++
  const rest = (lines: Line[]) => lettersOf(lines.slice(start, lines.length - end))
  return rest(a) !== rest(b) && !isCut(before, after)
}
