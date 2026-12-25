import { dense } from './dense.ts'
import { type Element, isIcon, type Node, parseContent } from './nodes.ts'

/** What ends a line of text. */
export const breaking = new Set<string>([
  'p',
  'h2',
  'h3',
  'h4',
  'li',
  'blockquote',
  'pre',
  'tr',
  'br',
  'figcaption',
  'hr',
])

const elementsIn = ({ children }: Element) => children.filter((child) => typeof child === 'object')

/** A number or a letter, and not several. */
const isSingle = (node: Element): boolean => {
  const parts = elementsIn(node)
  return parts.length < 2 && parts.every(isSingle)
}

/** What a fraction says in one line of text. Without a sign between its parts, one half would be 12. */
export const inLine = (fraction: Element): Node[] =>
  elementsIn(fraction).flatMap((part, at) => [
    // A binomial coefficient has no line.
    at === 0 ? '' : fraction.linethickness ? ' ' : '/',
    ...(isSingle(part) ? [part] : ['(', part, ')']),
  ])

const letter = '[\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}]'
/** Where a long word may break. Between the words of languages such as Khmer, the second sign stands for a space. */
const breaks = new RegExp(`\\u00ad|\\u200b(?<=${letter}\\u200b)(?=${letter})`, 'gu')

/**
 * Text with each word in one piece and each accent on its letter, so that a search or a filter finds what one reads.
 * Nothing else is touched: other invisible signs have a meaning in Persian, Hindi or emoji.
 */
export const readable = (text: string): string =>
  // Hardly any text has one of these, and then this takes no time. No letter needs more than a few accents, and to sort
  // the thousands of a bad joke would take minutes.
  /\u00ad|\u200b|[\u0300-\u036f]/.test(text)
    ? text.replace(/\P{M}[\u0300-\u036f]{1,9}/gu, (sign) => sign.normalize()).replace(breaks, '')
    : text

export function toText(nodes: Node[]): string {
  let text = ''
  const walk = (node: Node) => {
    if (typeof node === 'string') {
      text += node.replace(/\s+/g, ' ')
      return
    }
    for (const child of node.tag === 'mfrac' ? inLine(node) : node.children) walk(child)
    if (breaking.has(node.tag)) text += '\n'
    else if (node.tag === 'td' || node.tag === 'th') text += ' '
  }
  for (const node of nodes) walk(node)
  return readable(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

export const htmlToText = (html: string) => toText(parseContent(html))

/** Anything but signs that nobody sees, such as a space without a width or an empty letter. */
const isSeen = /[^\s\p{Cc}\p{Cf}\u115f\u1160\u2800\u3164]/u

/** Plain text on one line, for titles that may contain markup or entities. Most have none and need no parser. */
export function toLine(html: string): string {
  const text = readable(/[<&]/.test(html) ? htmlToText(html) : html)
  return isSeen.test(text) ? text.replace(/\s+/g, ' ').trim() : ''
}

const tag = /<(?!!)(?:(\/?)([a-z]\w*(?::\w+)?)\b[^<>]*>)?/gi

/** The same for a title. A tag formats it only when it is closed too. Else it is a word, as in "The <select> element". */
export function titleToLine(html: string): string {
  const all = new Set([...html.matchAll(tag)].map(([, end, name = '']) => end + name.toLowerCase()))
  const formats = (name = '') =>
    /^(br|hr|img|p|wbr)$/.test(name) || (all.has(name) && all.has(`/${name}`))
  return toLine(
    html.replace(tag, (sign, _, name) =>
      formats(name?.toLowerCase()) ? sign : `&lt;${sign.slice(1)}`,
    ),
  )
}

export function firstImage(nodes: Node[]): Element | undefined {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    if (node.tag === 'img' && !isIcon(node)) return node
    const nested = firstImage(node.children)
    if (nested) return nested
  }
  return undefined
}

export const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign] ?? sign,
  )

// Japanese and Chinese put no space between an address and the sign after it.
const address =
  /https?:\/\/[^\s<>"\u3001-\u3011\uff01-\uff1f]+[^\s<>"\u3001-\u3011\uff01-\uff1f.,;:!?)\]}'*_]/g

/** Plain text as HTML, in which addresses are links. */
export function withLinks(text: string): string {
  let html = ''
  let at = 0
  for (const found of text.matchAll(address)) {
    const [url] = found
    html += `${escapeHtml(text.slice(at, found.index))}<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>`
    at = found.index + url.length
  }
  return html + escapeHtml(text.slice(at))
}

export function excerpt(text: string, max = 280): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40)).replace(/[\s,;:.–\ud800-\udbff-]+$/, '')}…`
}

/** The beginning of a text. Half an emoji at the end would be no letter at all, and some parts of the app refuse it. */
export const beginning = (text: string, most: number) => text.slice(0, most).toWellFormed()

/** Where a text can break off when it goes on elsewhere, so that no emoji is cut in two. */
export const breakAt = (text: string, most: number) =>
  most - Number(/[\ud800-\udbff]/.test(text.charAt(most - 1)))

const denseLetters = new RegExp(`[${dense}]`, 'g')

/** Counts words. Where there are no spaces, about two characters make a word. */
export function countWords(text: string): number {
  const letters = text.match(denseLetters)?.length ?? 0
  const spaced =
    text.replace(denseLetters, ' ').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0
  return spaced + Math.round(letters / 2)
}

export const readingMinutes = (words: number) => Math.max(1, Math.round(words / 220))
