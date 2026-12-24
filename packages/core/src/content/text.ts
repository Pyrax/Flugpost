import { dense } from './dense.ts'
import { type Node, parseContent } from './nodes.ts'

const breaking = new Set([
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

const denseLetters = new RegExp(`[${dense}]`, 'g')

/** Counts words. Where there are no spaces, about two characters make a word. */
export function countWords(text: string): number {
  const letters = text.match(denseLetters)?.length ?? 0
  const spaced =
    text.replace(denseLetters, ' ').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0
  return spaced + Math.round(letters / 2)
}

export const readingMinutes = (words: number) => Math.max(1, Math.round(words / 220))
