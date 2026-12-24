import { type Node, parseContent } from './nodes.ts'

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

export function toText(nodes: Node[]): string {
  let text = ''
  const walk = (node: Node) => {
    if (typeof node === 'string') {
      text += node.replace(/\s+/g, ' ')
      return
    }
    for (const child of node.children) walk(child)
    if (breaking.has(node.tag)) text += '\n'
    else if (node.tag === 'td' || node.tag === 'th') text += ' '
  }
  for (const node of nodes) walk(node)
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
}

export const htmlToText = (html: string) => toText(parseContent(html))

/** Plain text on one line, for titles that may contain markup or entities. Most have none and need no parser. */
export const toLine = (html: string) =>
  (/[<&]/.test(html) ? htmlToText(html) : html).replace(/\s+/g, ' ').trim()

export function firstImage(nodes: Node[]): string | undefined {
  for (const node of nodes) {
    if (typeof node === 'string') continue
    if (node.tag === 'img') return node.src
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

export function excerpt(text: string, max = 280): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40)).replace(/[\s,;:.–\ud800-\udbff-]+$/, '')}…`
}

/** The beginning of a text. Half an emoji at the end would be no letter at all, and some parts of the app refuse it. */
export const beginning = (text: string, most: number) => text.slice(0, most).toWellFormed()

/** Counts words. Chinese, Japanese and Thai have no spaces, so there about two characters make a word. */
export function countWords(text: string): number {
  const dense = text.match(/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/g)?.length ?? 0
  const spaced =
    text
      .replace(/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/g, ' ')
      .match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0
  return spaced + Math.round(dense / 2)
}

export const readingMinutes = (words: number) => Math.max(1, Math.round(words / 220))
