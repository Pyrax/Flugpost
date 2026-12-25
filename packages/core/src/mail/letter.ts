import { parseHTML } from 'linkedom'
import { toHtml } from '../content/html.ts'
import { isSensible } from '../content/nesting.ts'
import { parseContent } from '../content/nodes.ts'
import { escapeHtml, htmlToText, withLinks } from '../content/text.ts'
import { mayShow } from '../http.ts'
import type { Addresses } from './pictures.ts'

/** Makes the content of an email fit to be read as an article. */

/** Deeper than any newsletter, although their tables stand in each other. */
const deepest = 250
const mostTags = 100_000

/** Texts that are in the email but that no mail program shows, such as the preview line and spare versions. */
const isHidden = (element: Element) =>
  element.hasAttribute('hidden') ||
  /display\s*:\s*none|visibility\s*:\s*hidden|max-height\s*:\s*0(px)?\s*(!important\s*)?(;|$)|opacity\s*:\s*0\s*(!important\s*)?(;|$)/i.test(
    element.getAttribute('style') ?? '',
  )

/** In the attribute or in the style, in pixels. */
function sizeOf(element: Element, side: 'width' | 'height'): number | undefined {
  const text =
    new RegExp(`(?:^|[;\\s])${side}\\s*:\\s*([\\d.]+)(?:px)?\\s*(?:!|;|$)`, 'i').exec(
      element.getAttribute('style') ?? '',
    )?.[1] ?? /^\s*([\d.]+)(px)?\s*$/.exec(element.getAttribute(side) ?? '')?.[1]
  return text === undefined ? undefined : Number(text)
}

/** Counts who opens the email, or keeps two things apart. */
const isTiny = (image: Element) =>
  (sizeOf(image, 'width') ?? 100) <= 3 || (sizeOf(image, 'height') ?? 100) <= 3
/** Such as the signs of social networks. Without its frame, a row of them becomes a tower. */
const isIcon = (image: Element) =>
  (sizeOf(image, 'width') ?? 100) <= 48 && (sizeOf(image, 'height') ?? 100) <= 48

const dropped = new Set(
  // No mail program plays anything, and loading it would tell the sender as much as a picture does.
  'head style script title meta link template iframe video audio object embed'.split(' '),
)
const tableParts = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th'])
/** Only what an article needs of each. */
const keep = (element: Element) =>
  ['href', 'src', 'alt', 'width', 'height', 'lang', 'id', 'name']
    .map((key) => {
      const value = element.getAttribute(key)
      return value ? ` ${key}="${escapeHtml(value)}"` : ''
    })
    .join('')

const isBold = /(?:^|;)\s*font(?:-weight)?\s*:[^;]*\b(?:bold(?:er)?|[6-9]00)\b/i
const isStruck = /(?:^|;)\s*text-decoration(?:-line)?\s*:[^;]*line-through/i
/** The tags that say it already. */
const boldTags = new Set('h1 h2 h3 h4 h5 h6 th b strong'.split(' '))
const struckTags = new Set('s del strike'.split(' '))
/** Many programs write titles and old prices only with a style. All else that it says is for the looks. */
function signsOf(element: Element, around: string[]): string[] {
  const style = element.getAttribute('style') ?? ''
  const isSaid = (tags: Set<string>) => around.some((name) => tags.has(name))
  const signs = [
    ...(isBold.test(style) && !isSaid(boldTags) ? ['strong'] : []),
    ...(isStruck.test(style) && !isSaid(struckTags) ? ['s'] : []),
  ]
  // Around nothing, they would leave an empty paragraph.
  return signs.length > 0 && element.textContent?.trim() ? signs : []
}

/** All that hold more than a line of text. A sign around them would break the page. */
function holdersIn(document: Document): Set<Element> {
  const holders = new Set<Element>()
  const blocks =
    'table, tr, td, th, div, center, section, article, header, footer, address, p, ul, ol, li, h1, h2, h3, h4, h5, h6, blockquote, pre, figure, img, hr'
  for (const block of document.querySelectorAll(blocks))
    for (let up = block.parentElement; up && !holders.has(up); up = up.parentElement)
      holders.add(up)
  return holders
}

interface Reading {
  html: string
  /** The line that mail programs show below the subject. */
  preview: string
}

/**
 * Emails are built from tables. Only those that hold a table stay one, such as the items of an order. `pictures`
 * takes the addresses of those that came along with the email, and the text only has their numbers, see pictures.ts.
 */
export function readDesign(source: string, pictures: Addresses = new Map()): Reading {
  if (!isSensible(source, deepest, mostTags))
    return { html: readPlain(htmlToText(source)), preview: '' }
  // Mail servers and programs put things before and behind the page, and a page has only one beginning.
  const { document } = parseHTML(
    `<html>${source.replace(/<!doctype[^<>]*>|<\/?html(\s[^<>]*)?>/gi, '')}</html>`,
  )
  let preview = ''
  let html = ''
  const holders = holdersIn(document)
  /** The names of the tags around the place that is written now. */
  const around: string[] = []
  const inside = (element: Element) => {
    for (const child of element.childNodes) write(child as unknown as Node)
  }
  const wrap = (element: Element, name: string, attributes = '') => {
    around.push(name)
    const signs = holders.has(element) ? [] : signsOf(element, around)
    around.push(...signs)
    html += `<${name}${attributes}>${signs.map((sign) => `<${sign}>`).join('')}`
    inside(element)
    for (const tag of [name, ...signs].reverse()) html += `</${tag}>`
    around.length -= signs.length + 1
  }
  const writeImage = (image: Element) => {
    if (isTiny(image)) return
    const about = escapeHtml(image.getAttribute('alt') ?? '')
    const source = image.getAttribute('src')?.trim() ?? ''
    if (isIcon(image)) html += about
    else if (/^https?:/i.test(source)) html += `<img${keep(image)}>`
    else if (/^(cid|data):/i.test(source)) {
      if (!pictures.has(source)) pictures.set(source, pictures.size + 1)
      image.setAttribute('src', `cid:${pictures.get(source)}`)
      html += `<img${keep(image)}>`
    } else html += ` ${about} `
  }
  const places = new Set(
    [...document.querySelectorAll('[id], [name]')].flatMap((place) => [
      place.getAttribute('id'),
      place.getAttribute('name'),
    ]),
  )
  /** Leads to a place that this email does not have. */
  const isDead = (link: string) => link.startsWith('#') && !places.has(link.slice(1))
  function write(node: Node) {
    if (node.nodeType === 3) html += escapeHtml(node.textContent ?? '')
    if (node.nodeType !== 1) return
    const element = node as Element
    const name = element.localName.toLowerCase()
    if (dropped.has(name)) return
    // Outlook has names of its own for things that nobody else knows.
    if (name === 'body' || /[^a-z0-9]/.test(name)) return inside(element)
    if (isHidden(element)) preview ||= plain(element.textContent ?? '')
    else writeTag(element, name)
  }
  function writeTag(element: Element, name: string) {
    if (name === 'img') writeImage(element)
    else if (name === 'br' || name === 'hr') html += `<${name}>`
    else if (isDead(element.getAttribute('href') ?? '')) inside(element)
    // On a website, both are for searching and signing up. In an email, a form can stand around all of the text.
    else if (name === 'button') inside(element)
    else if (name === 'form' || (tableParts.has(name) && !isInTable(element)))
      wrap(element, 'div', keep(element))
    else wrap(element, name, keep(element))
  }
  const tables = new Map<Element, boolean>()
  function isInTable(element: Element): boolean {
    const table = element.closest('table')
    if (!table) return false
    const known = tables.get(table) ?? isTable(table)
    tables.set(table, known)
    return known
  }
  inside(document.documentElement as unknown as Element)
  return { html: safe(html), preview }
}

/** Rows that all have the same columns, and nothing in them but text. */
function isTable(table: Element): boolean {
  if (table.querySelector('table, img, h1, h2, h3, p + p')) return false
  const rows = [...table.querySelectorAll('tr')].map((row) => row.children.length)
  return rows.length > 1 && rows.every((count) => count > 1 && count === rows[0])
}

/** Without the invisible signs that keep the text of the email itself out of the preview. */
const plain = (text: string) =>
  text
    .replace(
      /\u034f|[\u00ad\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u2060-\u206f\ufeff]/g,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim()

/** A picture could name a device at home, and showing it would open that address. */
const safe = (html: string) =>
  toHtml(parseContent(html, undefined, (url) => mayShow(url, 'mail:', {})))

/**
 * Some programs break long lines with a space at the end, which means that the text goes on, as long as the next line is
 * quoted as deeply.
 */
export function unfold(text: string, isGlued: boolean): string {
  const lines: { quote: string; text: string; isOpen: boolean }[] = []
  for (const line of text.split(/\r?\n/)) {
    const [, quote = '', rest = ''] = /^(>*) ?(.*)$/.exec(line) ?? []
    // Two dashes and a space stand before the signature.
    const isOpen = rest.endsWith(' ') && rest !== '-- '
    const piece = isOpen && isGlued ? rest.slice(0, -1) : rest
    const last = lines.at(-1)
    if (last?.isOpen && last.quote === quote && rest !== '-- ') {
      last.text += piece
      last.isOpen = isOpen
    } else lines.push({ quote, text: piece, isOpen })
  }
  return lines.map(({ quote, text }) => `${quote}${quote && ' '}${text}`).join('\n')
}

/** Only at the end, because a digest has many emails with a signature each. */
const signature = /\n-- \n(?:(?![-_=*]{5})[^\n]*\n){0,10}[^\n]*$/

/** How far a line is set in. In a patch, a sign stands before that. */
const insetOf = (line: string) =>
  /^[+-]?([ \t]*)/.exec(line)?.[1]?.replaceAll('\t', '    ').length ?? 0

/** Code and tables say something with their spaces. A paragraph that is set in as a whole or at its beginning does not. */
function needsSpaces(part: string): boolean {
  const lines = part.split('\n')
  // Long lines are text, which a phone would show in a box to push sideways.
  if (lines.some((line) => line.length > 120)) return false
  if (lines.filter((line) => /\S(?: {3,}|\t+)\S/.test(line)).length > 1) return true
  const isList = /^\s*(?:[*•]|\d+[.)])\s/.test(part)
  const insets = lines.map(insetOf)
  const least = insets.reduce((a, b) => Math.min(a, b))
  return !isList && insets.slice(1).some((inset) => inset >= least + 4)
}

/** Plain text with links that work and paragraphs. */
export function readPlain(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(signature, '')
    .split(/\n(?:[ \t]*\n)+/)
    .map((part) => part.replace(/^\s*\n/, '').trimEnd())
    .filter((part) => part && !/^[-=_*~#\s]+$/.test(part))
    .map((part) =>
      needsSpaces(part)
        ? `<pre>${withLinks(part)}</pre>`
        : `<p>${withLinks(part.trim()).replace(/\n/g, '<br>')}</p>`,
    )
    .join('')
}

/** Newsletters begin with a link to their page on the web, which says nothing about them. */
export const beginningOf = (html: string) =>
  plain(
    htmlToText(html)
      .split('\n')
      .filter((line) => !isWebLink.test(line))
      .join(' '),
  )

const isWebLink =
  /^.{0,60}\b(view|read|open|see|im|in your|diese|website|online|webversion|browser)\b.{0,40}\b(browser|online|web|webversion|app)\b.{0,30}$/i
