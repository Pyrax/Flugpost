import type { Element, Node } from '../content/nodes.ts'
import { beginning, excerpt, toText } from '../content/text.ts'

/** What programs write around a text. In a list, it would stand where the first words of the article belong. */
const added = [
  // Reddit, Lobsters, and Hacker News through hnrss.org
  /^submitted by \/?u\/\S+(?: to \/?r\/\S+)?/,
  /^(?:\[link\] \[comments\]|Comments)$/,
  /^(?:Article URL|Comments URL|Points|# Comments): \S+$/,
  // WordPress, always at the end, and Medium
  /^The post .+ (?:appeared first|first appeared) on .{1,60}$(?![\s\S]{200})/,
  /^.+ was originally published in .+ on Medium\b.*$/,
  /^arXiv:\S+ Announce Type: \S+ Abstract: /,
  /^(?:© \d{4}|Learn more about your ad choices|Hosted on Acast)\b.{0,90}$/,
  /^(?:Get our|Sign up (?:for|to)|Subscribe (?:for|to)) .{0,60}\b(?:newsletter|email)\b.{0,60}$/,
  /(?<=[.!?…»”")\]\n]) *\[?(?:Continue reading|Read (?:more|(?:the )?(?:full|whole) (?:article|story|post))|Weiterlesen|Mehr lesen|Lire la suite|Leer más)\b.{0,90}$/,
]
const all = new RegExp(added.map(({ source }) => source).join('|'), 'gimu')

/** On one line, the short text that the Guardian writes above an article would run into its first sentence. */
export const inSentences = (text: string) =>
  text.replace(/(?<=[\p{L}\p{N}])\n{2,}(?=\p{Lu})/gu, '. ')
/** With an empty line between its paragraphs, because a line break may be in the middle of a sentence. */
export const inParagraphs = (nodes: Node[]) =>
  nodes
    .map((node) => toText([node]))
    .filter(Boolean)
    .join('\n\n')

/** Looks only at the beginning, because a text made for it could keep these patterns busy for minutes. */
const clean = (nodes: Node[]) => {
  const start = beginning(inParagraphs(nodes), 5000).replace(/ {2,}/g, ' ')
  return excerpt(inSentences(start.replace(all, '').trim())).replace(/ ?\[(?:…|\.\.\.)\]$/, '…')
}

const aside = new Set<string>(['h2', 'h3', 'h4', 'pre', 'figure', 'table'])

/** The first sentences of an article, for lists. Headings, code, tables and what is below a photo tell little on their own. */
export function teaserFrom(nodes: Node[]): string {
  // A letter may hold its parts in tables, with only the line about unsubscribing below them. Among more text, a small
  // table is a photo with its caption, as Blogger writes it, or a hint. Without a story, it is a list of prices or files
  // when a sentence stands beside it, and otherwise one of headlines.
  const tables = nodes.filter(isTable)
  const words = toText(nodes.filter(isWords))
  const isLetter =
    toText(tables).length > words.length && (tables.some(hasStory) || !sentence.test(words))
  const isText = (node: Node) => (isTable(node) ? isLetter || isPage(node) : isWords(node))
  return clean(nodes.filter(isText)) || clean(nodes)
}

const isWords = (node: Node) => typeof node === 'string' || !aside.has(node.tag)
const isTable = (node: Node): node is Element => typeof node === 'object' && node.tag === 'table'
/** Old websites and many newsletters hold all of their text in one large table. */
const isPage = (table: Element) => toText([table]).length > 1000
const sentence = /[.!?…！？؟।]["'”»)」]*$|。/m
/** A sentence may have a link such as "Read more" behind it. Then only the number of words in its cell shows it. */
const hasStory = (table: Element) =>
  sentence.test(toText([table])) ||
  table.children.some((row) => typeof row === 'object' && row.children.some(hasManyWords))
const hasManyWords = (cell: Node) =>
  toText([cell])
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{M}]{2}/u.test(word)).length > 9
