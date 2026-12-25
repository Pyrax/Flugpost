import type { Node } from './nodes.ts'
import { breaking, countWords, toText } from './text.ts'
import { hasNumber, timesIn, wordsOf } from './times.ts'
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
    if (node.tag === 'td' || node.tag === 'th') line.text += ' '
    if (breaking.has(node.tag)) end()
  }
  for (const node of nodes) walk(node, false)
  end()
  return lines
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
  const isStamp = stamp.test(text)
  const isTime = timesIn(words, isStamp)
  const own = words.filter((word, index) => !isTime[index] && !hasNumber(word))
  const count = countWords(own.join(' '))
  // "3 comments" and "Updated: 24 December" may also come and go as a whole.
  if (words.some(hasNumber) && count < 3) return ''
  if (isStamp && own.length < words.length && count < 5) return ''
  if (isStamp && !/\p{L}/u.test(text.replace(stamp, ''))) return ''
  return (count < (isStamp ? 12 : 6) ? own : words).join('')
}

const lettersOf = (lines: Line[]) => lines.map(gistOfLine).join('')

/** Two texts with the same one differ only in what is no edit. */
export const gistOf = (nodes: Node[]) => lettersOf(linesOf(nodes))

/** What an AI reads of an article for a title and a summary has about as many letters. */
const startOf = (nodes: Node[]) => gistOf(nodes).slice(0, 1500)

/** Whether someone changed the beginning of a text, and not only what stands further down. */
export const isOtherStart = (before: Node[], after: Node[]) => startOf(before) !== startOf(after)

/**
 * The same for a title. The lists of some websites have "2 hours ago" or a date before or after it. Any other number
 * may be what the title is about.
 */
export function gistOfTitle(title: string): string {
  const words = wordsOf(title)
  const isTime = timesIn(words)
  return words.slice(isTime.indexOf(false), isTime.lastIndexOf(false) + 1).join('')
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
