import type { Node } from './nodes.ts'
import { breaking, countWords, toText } from './text.ts'
import { hasNumber, timesIn, wordsOf } from './times.ts'
import { continueTeaser, teaserWords } from './whole.ts'

interface Line {
  text: string
  /** The part of it that is no link. */
  free: string
  /** Within a table. */
  isRow: boolean
}

function linesOf(nodes: Node[]): Line[] {
  const lines: Line[] = []
  let line: Line = { text: '', free: '', isRow: false }
  const end = () => {
    lines.push(line)
    line = { text: '', free: '', isRow: false }
  }
  const walk = (node: Node, isLink: boolean, isRow: boolean) => {
    if (typeof node === 'string') {
      line.text += node
      if (!isLink) line.free += node
      line.isRow ||= isRow
      return
    }
    const isCell = node.tag === 'td' || node.tag === 'th'
    for (const child of node.children) walk(child, isLink || node.tag === 'a', isRow || isCell)
    if (isCell) walk(' ', false, isRow)
    if (breaking.has(node.tag)) end()
  }
  for (const node of nodes) walk(node, false, false)
  end()
  return lines
}

/** Whether most of a line leads somewhere else. */
const isLinked = ({ text, free }: Line) => text.length - free.length > text.trim().length / 2

/** "Updated: …" and even a sentence such as "This article was last updated on …" only say when. */
const stamp =
  /updated|aktualisiert|mis à jour|actualizado|aggiornato|bijgewerkt|atualizado|published|veröffentlicht|publié/i

/** A short line with one of these words counts what readers did, or how long they will need. */
const counter = new RegExp(
  [
    /comment|kommentar|comentári|comentario|reacties|komentarz|コメント|评论|評論/,
    /\b(?:likes?|upvotes?|shares?|repl(?:y|ies)|views?|reads?|clicks?|downloads?|stars|followers?|subscribers?|reactions?|words)\b/,
    /gefällt|geteilt|\bteilen\b|antworten|aufrufe|klicks|abonnent|reaktionen|wörter|j[’']aime|partages|réponses|\bvues\b|abonnés|réactions/,
    /me gusta|compartid|respuestas|visitas|seguidores|reacciones|mi piace|condivision|risposte|visualizza|visualiza|reazioni/,
    /curtidas|compartilha|respostas|reações|gedeeld|antwoorden|weergaven|volgers|polubie|udostępnie|odpowiedzi|wyświetle/,
    /いいね|閲覧|返信|点赞|阅读|转发|浏览|回复/,
    /reading time|lesezeit|lesedauer|temps de lecture|tiempo de lectura|tempo di lettura|leestijd|tempo de leitura|czas czytania|読了/,
    /просмотр|комментари|yorum|댓글|조회|تعليق/,
    // Below many blogs, such as "[Total: 23 Average: 4.5]" or "Average rating 4.6 / 5. Vote count: 23".
    /average rating|vote count|votes?, average|total:\P{L}*average:|\bvisited \d+ times/u,
    /bewertungen\b|gesamt:\P{L}*durchschnitt:|note moyenne|nombre de votes|puntuación media|recuento de votos/u,
    // On Hacker News, or in "4.5/5 - (23 votes)" below a blog, that is all there is in the line. In a table of a league
    // or of an election it is not.
    /^\P{L}*(?:points?|votes?|stimmen?|hits?|plays?|claps?|visits?|visitors?|zugriffe|besucher(?: heute| gesamt)?)\P{L}*$/u,
  ]
    .map(({ source }) => source)
    .join('|'),
  'iu',
)

/** Dates and times of day in numbers, such as "24.12.2026, 10:14". A month may have any name, as in "24. prosince 2026". */
const clock = new RegExp(
  `(?<!\\d)(?:${[
    /\d{4}([./-])\d{1,2}\1\d{1,2}|\d{1,2}([./-])\d{1,2}\2(?:\d{4}|\d\d)|\d{1,2}\.\d{1,2}\.(?=,? \S)/,
    /\d{1,2}\.? \p{L}{3,} (?:19|20)\d\d/u,
    /(?:[01]?\d|2[0-3])[:h][0-5]\d(?::[0-5]\d)?|\d{1,2}[時时]\d{1,2}分/,
    /\d{1,2}(?:[.h]\d\d)? ?(?:uhr|h|[ap]\.?m)(?!\p{L})|(?<=(?:kl\.?|ore|godz\.?) )\d{1,2}\.\d\d/u,
  ]
    .map(({ source }) => source)
    .join('|')})(?!\\d)`,
  'giu',
)

/** The numbers of a short line that are neither a date nor a year. In a table, a year may be any other number. */
function figuresIn(text: string, isRow: boolean): string[] {
  const words = wordsOf(text.replace(clock, ' '))
  const isTime = timesIn(words)
  return words.filter(
    (word, index) => hasNumber(word) && !isTime[index] && (isRow || !/^(19|20)\d\d$/.test(word)),
  )
}

/**
 * The letters of a line in which only an edit makes a difference. In a short one, the number may be a date, a counter or
 * a reading time, and does not count then. In a sentence, or beside other words, it does: "150 dead" may become "5 dead".
 * A line that is mostly a link leads to another article, and that changes with every visit.
 */
function gistOfLine(line: Line): string {
  const { text, free, isRow } = line
  const words = wordsOf(text)
  const isStamp = stamp.test(text)
  if (isLinked(line) && words.length < 20)
    return isRow && !isStamp && !counter.test(text) ? figuresIn(free, true).join('') : ''
  const isTime = timesIn(words, isStamp)
  const own = words.filter((word, index) => !isTime[index] && !hasNumber(word))
  const count = countWords(own.join(' '))
  if (count >= (isStamp ? 12 : 6)) return words.join('')
  // A number alone says too little.
  const isFact = !isStamp && (own.length > 0 || isRow) && !counter.test(text)
  const figures = isFact ? figuresIn(text, isRow) : []
  // "3 comments" and "Updated: 24 December" may also come and go as a whole.
  if (words.some(hasNumber) && count < 3 && figures.length === 0) return ''
  if (isStamp && own.length < words.length && count < 5) return ''
  if (isStamp && !/\p{L}/u.test(text.replace(stamp, ''))) return ''
  return [...own, ...figures].join('')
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
  const last = linesOf(nodes).findLast(({ text }) => text.trim())
  return last !== undefined && (/(…|\.{3})[\])]?\s*$/.test(last.text) || isLinked(last))
}

/** Whether so many words can only be the beginning, because the website asks for money by now. */
export const isMuchLess = (words: number, before: number) => words < before / 2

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
  const isSame = (x?: Line, y?: Line) => x?.text === y?.text && x?.free === y?.free
  // Most lines are as they were, and nobody has to look at their words.
  const most = Math.min(a.length, b.length)
  let start = 0
  while (start < most && isSame(a[start], b[start])) start++
  let end = 0
  while (end < most - start && isSame(a.at(-1 - end), b.at(-1 - end))) end++
  const rest = (lines: Line[]) => lettersOf(lines.slice(start, lines.length - end))
  return rest(a) !== rest(b) && !isCut(before, after)
}
