import { Parser } from 'htmlparser2'
import { isSensible } from './nesting.ts'

/**
 * Article HTML is never shown as HTML. It is parsed into this small tree, which keeps only known tags and safe
 * attributes. The app turns it into React elements, so markup from a feed can never run as code.
 */
export type Node = string | Element

export interface Element {
  tag: Tag
  children: Node[]
  href?: string
  src?: string
  alt?: string
  title?: string
  lang?: string
  /** The number of the first item, where a list goes on after a picture or a paragraph. */
  start?: number
  /** A list that counts down. It always has a `start`. */
  reversed?: boolean
  /** The size of a picture, so that its place is kept free before it has loaded. */
  width?: string
  height?: string
  /** Of a fraction. A binomial coefficient is one without a line. */
  linethickness?: string
  /** The name of a place, such as a note at the end, if a link in the same text leads to it. */
  id?: string
  /** The name of the place in the same text to which this link leads. The text may not have it. */
  goal?: string
}

const tags = [
  'p',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'code',
  'figure',
  'figcaption',
  'table',
  'tr',
  'td',
  'th',
  'hr',
  'br',
  'img',
  'a',
  'strong',
  'em',
  's',
  'sub',
  'sup',
  'mark',
  'video',
  'audio',
  'embed',
  // Formulas, which every browser can draw.
  'math',
  'mrow',
  'mi',
  'mn',
  'mo',
  'mtext',
  'mfrac',
  'msqrt',
  'mroot',
  'msup',
  'msub',
  'msubsup',
  'mover',
  'munder',
  'munderover',
  'mtable',
  'mtr',
  'mtd',
] as const
export type Tag = (typeof tags)[number]

const known = new Set<string>(tags)
const rename = new Map<string, Tag>([
  ['h1', 'h2'],
  ['h5', 'h4'],
  ['h6', 'h4'],
  ['b', 'strong'],
  ['i', 'em'],
  ['cite', 'em'],
  ['del', 's'],
  ['strike', 's'],
  ['kbd', 'code'],
  ['samp', 'code'],
  ['dl', 'ul'],
  ['dt', 'li'],
  ['dd', 'li'],
  ['iframe', 'embed'],
  // The number of parts decides what a fraction or a power looks like, so none may dissolve into several.
  ['semantics', 'mrow'],
  ['mstyle', 'mrow'],
  ['mpadded', 'mrow'],
  ['menclose', 'mrow'],
  ['mfenced', 'mrow'],
])
const blocks = new Set<string>([
  'p',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'blockquote',
  'pre',
  'figure',
  'table',
  'hr',
  'video',
  'audio',
  'embed',
])
const isPlayer = ({ tag }: Element) => tag === 'video' || tag === 'audio'
export const isBlock = (node: Node) => typeof node === 'object' && blocks.has(node.tag)
/** Containers that end a paragraph but add nothing themselves. */
const wrappers = new Set([
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'center',
  'address',
  'details',
  'summary',
])
const cells = new Set(['tr', 'td', 'th'])
const dropped = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  // The source code of a formula, and signs in it that only keep a place free.
  'annotation',
  'annotation-xml',
  'mphantom',
  'form',
  'button',
  'input',
  'select',
  'textarea',
  'object',
  'applet',
  'head',
  'title',
  'canvas',
  'dialog',
  'nav',
])
export const isDropped = (name: string) => dropped.has(name)
/** The same formula once more, drawn with letters or as a picture for old browsers. */
const isCopyOfFormula = ({ class: name = '' }: Record<string, string>, { children }: Element) =>
  /\b(katex-html|mwe-math-fallback-image)/.test(name) &&
  // Some feeds send only this one. A formula stands right before its copy, and to look at all that is above it takes
  // very long in a text made for that.
  children.slice(-8).some((node) => typeof node === 'object' && node.tag === 'math')
/**
 * Buttons to subscribe or share, which Substack, Ghost and WordPress also put into their feeds. Where Ghost shows a link
 * as a card, the icon of its website has no size and would be as large as a photo.
 */
const widget =
  /\b(?:subscription-widget-wrap|kg-signup-card|kg-bookmark-metadata|sharedaddy|jp-relatedposts|addtoany_share_save_container)\b/
/** No article nests this far. Every step down costs room on the stack of the functions that walk the tree. */
const deepest = 60
const voids = new Set<string>(['br', 'hr', 'img', 'embed'])
/** Longer than any article. */
const longest = 2_000_000

/** Stands for a picture that came along with an email, see mail/pictures.ts. No browser can load it. */
export const isInside = (url: string) => /^cid:\d+$/.test(url)

/** `mayShow` decides about the address of each picture and sound. */
export function parseContent(
  source: string,
  baseUrl?: string | null,
  mayShow: (url: string) => boolean = (url) => !isInside(url),
): Node[] {
  const text = source.slice(0, longest)
  // What is nested to keep this app busy is shown as plain text.
  const html = isSensible(text, 250, 200_000) ? text : text.replace(/<[^<>]*>?/g, ' ')
  const places = placesFor(html, baseUrl)
  const root: Element = { tag: 'p', children: [] }
  /** The element that takes what comes next, for each tag that is open. */
  const stack = [root]
  let skipping = 0
  const top = () => stack.at(-1) as Element
  /** Many films and sounds name their file in a tag of its own, and often the same one in several formats. */
  const addFile = (player: Element, address?: string) => {
    if (!isPlayer(player) || player.src) return
    const src = safeUrl(address, baseUrl)
    if (src && mayShow(src)) player.src = src
  }
  /** Returns the element that takes what comes next. */
  const add = (tag: Tag, attributes: Record<string, string>): Element => {
    const built = build(tag, attributes, baseUrl)
    const element = built?.src && !mayShow(built.src) ? undefined : built
    if (element) top().children.push(element)
    const isOpen = element && !voids.has(tag) && stack.length < deepest
    return isOpen ? Object.assign(element, places.take()) : top()
  }

  const parser = new Parser({
    onopentag(name, attributes) {
      const isLeftOut = dropped.has(name) || widget.test(attributes.class ?? '')
      if (skipping > 0 || isLeftOut || isCopyOfFormula(attributes, top())) {
        skipping++
        return
      }
      places.meet(attributes)
      const tag = rename.get(name) ?? (known.has(name) ? (name as Tag) : undefined)
      // Readability takes the text of old websites out of the table that holds the whole page, but not out of its cell.
      const isLoose = cells.has(name) && !stack.some((element) => element.tag === 'table')
      if (!tag || isLoose) {
        if (wrappers.has(name) || isLoose) top().children.push('\n\n')
        if (name === 'source') addFile(top(), attributes.src)
        stack.push(top())
        return
      }
      if (isEmoji(tag, attributes)) {
        top().children.push(attributes.alt ?? '')
        stack.push(top())
        return
      }
      stack.push(add(tag, attributes))
    },
    ontext(text) {
      if (skipping > 0) return
      const place = text.trim() ? places.take() : undefined
      if (place) top().children.push({ tag: 'a', children: [], ...place })
      top().children.push(text)
    },
    onclosetag(name) {
      if (skipping > 0) {
        skipping--
        return
      }
      // A tag that the text ends in the middle of is closed without ever having been open.
      if (stack.length > 1) stack.pop()
      if (wrappers.has(name)) top().children.push('\n\n')
    },
  })
  parser.end(html)
  return paragraphs(root.children)
}

/** WordPress sends each emoji as a picture and keeps the sign itself in its description. */
const isEmoji = (tag: Tag, { alt, class: name = '' }: Record<string, string>) =>
  tag === 'img' && Boolean(alt) && /\bwp-smiley\b/.test(name)

function build(
  tag: Tag,
  attributes: Record<string, string>,
  baseUrl?: string | null,
): Element | undefined {
  if (tag === 'img') return buildPicture(attributes, baseUrl)
  const element: Element = { tag, children: [], ...firstNumber(attributes) }
  if (tag === 'a') Object.assign(element, linkTo(attributes.href, baseUrl))
  if (isPlayer(element) || tag === 'embed') {
    const src = safeUrl(attributes.src, baseUrl)
    if (src) element.src = src
    else if (tag === 'embed') return undefined
  }
  if (tag === 'ol' && attributes.reversed !== undefined) element.reversed = true
  if (tag === 'mfrac' && /^0/.test(attributes.linethickness ?? '')) element.linethickness = '0'
  if (attributes.lang) element.lang = attributes.lang
  return element
}

/** Where scripts of websites find a picture that they load late, and hide until then. */
const lateSource = (attributes: Record<string, string>) =>
  attributes['data-src'] ?? attributes['data-lazy-src'] ?? attributes['data-original']

/**
 * A picture that no browser shows only tells somebody that the article was opened. One that exists in several sizes is
 * meant to be seen, and Next.js gives it a width and a height of 0 where its style says how large it is. A whole article
 * comes without its styles, but Next.js also marks each picture.
 */
function isUnseen(attributes: Record<string, string>): boolean {
  const { width = '', height = '', style = '', hidden, srcset } = attributes
  if (width === '1' || height === '1') return true
  if (srcset || attributes['data-nimg'] || lateSource(attributes)) return false
  const isNothing = Number.parseFloat(width) === 0 && Number.parseFloat(height) === 0
  return (
    (isNothing && !/width/i.test(style)) ||
    hidden !== undefined ||
    /(?:^|[;\s])(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:width|height)\s*:\s*[01]px)/i.test(
      style,
    )
  )
}

function buildPicture(
  attributes: Record<string, string>,
  baseUrl?: string | null,
): Element | undefined {
  const { width = '', height = '', alt, title } = attributes
  if (isUnseen(attributes)) return undefined
  const address = lateSource(attributes) ?? attributes.src
  const src =
    safeUrl(address, baseUrl) ??
    safeUrl(largest(attributes.srcset), baseUrl) ??
    (address && isInside(address) ? address : undefined)
  if (!src) return undefined
  return {
    tag: 'img',
    children: [],
    src,
    ...(alt && { alt }),
    ...(title && { title }),
    ...(isSize(width) && isSize(height) && { width, height }),
  }
}

/** A sign or a formula, which belongs into the line and is too small to stand for the article. */
export const isIcon = ({ width, height }: Pick<Element, 'width' | 'height'>) =>
  Number(width) <= 48 && Number(height) <= 48

/** A list goes on counting below a picture that stands between its items. */
const firstNumber = ({ start = '' }: Record<string, string>) =>
  /^(0|[1-9]\d{0,5})$/.test(start) ? { start: Number(start) } : {}

/** The name after the # of a link to another place on the same page. An email has places, but no address. */
function goalOf(address: string | undefined, baseUrl?: string | null): string | undefined {
  if (!address?.includes('#')) return undefined
  try {
    if (!baseUrl) return address.startsWith('#') ? decodeURIComponent(address.slice(1)) : undefined
    const [link, base] = [new URL(address, baseUrl), new URL(baseUrl)]
    // What follows the ? often only says that someone comes from the feed.
    const pageOf = ({ host, pathname }: URL) => host + pathname.replace(/\/$/, '')
    return pageOf(link) === pageOf(base) ? decodeURIComponent(link.hash.slice(1)) : undefined
  } catch {
    return undefined
  }
}

function linkTo(address?: string, baseUrl?: string | null): Pick<Element, 'href' | 'goal'> {
  const href = safeUrl(address, baseUrl, ['http:', 'https:', 'mailto:'])
  const goal = goalOf(address, baseUrl)
  return { ...(href && { href }), ...(goal && { goal }) }
}

/** Finds the places to which the links of a text lead, on the page of that text. */
function placesFor(html: string, baseUrl?: string | null) {
  const links = html.matchAll(/\shref\s*=\s*["']?([^"'\s>]*#[^"'\s>]+)/gi)
  const goals = new Set([...links].map(([, href]) => goalOf(href, baseUrl)))
  let id: string | undefined
  return {
    meet(attributes: Record<string, string>) {
      const name = attributes.id || attributes.name
      if (name && goals.has(name)) id = name
    },
    /** A tag that is not kept, or shows nothing, leaves its name to what comes next. */
    take(): Pick<Element, 'id'> | undefined {
      const place = id ? { id } : undefined
      id = undefined
      return place
    },
  }
}

const isSize = (text: string) => /^[1-9]\d{1,4}$/.test(text)

const largest = (srcset?: string) =>
  srcset
    ?.split(/,\s+/)
    .map((part) => part.trim().split(/\s+/))
    .sort((a, b) => Number.parseFloat(b[1] ?? '1') - Number.parseFloat(a[1] ?? '1'))[0]?.[0]

export function safeUrl(
  url: string | null | undefined,
  base?: string | null,
  protocols = ['http:', 'https:'],
): string | undefined {
  if (!url?.trim()) return undefined
  try {
    const parsed = new URL(url.trim(), base ?? undefined)
    return protocols.includes(parsed.protocol) ? parsed.href : undefined
  } catch {
    return undefined
  }
}

/** Groups loose text and inline elements into paragraphs, so every top-level node is a block. */
function paragraphs(nodes: Node[]): Node[] {
  const result: Node[] = []
  let inline: Node[] = []
  const flush = () => {
    const children = trim(inline)
    if (children.length > 0) result.push({ tag: 'p', children })
    inline = []
  }
  for (const [index, node] of nodes.entries()) {
    if (typeof node === 'string') {
      for (const [place, part] of node.split(/\n\s*\n/).entries()) {
        if (place > 0) flush()
        if (part) inline.push(part)
      }
    } else if (node.tag === 'br' && isBreak(nodes.slice(index + 1, index + 3))) {
      flush()
    } else if (blocks.has(node.tag) || (isPhoto(node) && trim(inline).length === 0)) {
      flush()
      result.push(...blocksOf(node))
    } else {
      inline.push(node)
    }
  }
  flush()
  return result
}

const isPhoto = (node: Element) => node.tag === 'img' && !isIcon(node)

/** Old websites have several paragraphs within one, which would then stand without a space between them. */
const isOnlyAround = ({ tag, children }: Element) =>
  tag === 'p' && children.some((node) => typeof node === 'object' && node.tag === 'p')

function blocksOf(node: Element): Node[] {
  if (isOnlyAround(node)) return paragraphs(node.children)
  const block = clean(node)
  return block ? [block] : []
}

/** Two line breaks make a paragraph, also with spaces between them. */
const isBreak = ([node, next]: Node[]): boolean =>
  typeof node === 'object' ? node.tag === 'br' : !!next && !node?.trim() && isBreak([next])

function clean(node: Element): Element | undefined {
  if (node.tag === 'blockquote' || node.tag === 'li') {
    const children = paragraphs(node.children)
    const only = children[0]
    const isLine = children.length === 1 && typeof only === 'object' && only.tag === 'p'
    node.children = isLine ? only.children : children
    if (isLine && only.id) node.id ??= only.id
  } else if (isPlayer(node)) {
    // What it holds is only for browsers that cannot play it, such as "Your browser does not support this".
    node.children = []
  } else if (node.tag !== 'pre') {
    const children = node.children.map((child) =>
      typeof child === 'object' &&
      (blocks.has(child.tag) || child.tag === 'li' || child.tag === 'tr')
        ? clean(child)
        : child,
    )
    node.children = trim(children.filter((child) => child !== undefined))
    if (node.reversed)
      node.start ??= node.children.filter((child) => typeof child === 'object').length
    tidy(node)
  }
  const empty = node.children.length === 0 && !node.src && node.tag !== 'hr'
  return empty ? undefined : (codeIn(node) ?? node)
}

function tidy(node: Element) {
  if (/^h\d$/.test(node.tag)) dropAnchor(node)
  if (node.tag === 'figure') node.children = withCaption(node.children)
  if (node.tag === 'tr') node.children = withoutLineNumbers(node.children)
}

const wordsIn = (node: Node): string =>
  typeof node === 'string' ? node : node.children.map(wordsIn).join('')

/** Many blogs have a sign such as # behind each heading, which leads only to the heading itself. */
function dropAnchor(heading: Element) {
  const hasWords = (node: Node) => /[\p{L}\p{N}]/u.test(wordsIn(node))
  // Asked once, because in a heading made of thousands of pictures the question takes long.
  const isNamed = hasWords(heading)
  // The sign may be a small picture. Without any words, the picture is the heading.
  const isAnchor = (node: Node) =>
    typeof node === 'object' && node.goal && !hasWords(node) && (isNamed || !holdsPicture(node))
  const anchor = heading.children.find(isAnchor)
  if (typeof anchor !== 'object') return
  heading.children = heading.children.filter((node) => node !== anchor)
  // Links may lead to its name.
  heading.id ??= anchor.id
}

/** Some outlets write below a photo without saying that it is the caption. */
function withCaption(children: Node[]): Node[] {
  const hasWords = (node: Node) => Boolean(wordsIn(node).trim())
  const isLoose = (node: Node) =>
    typeof node === 'string' || !(isBlock(node) || /^(img|figcaption)$/.test(node.tag))
  const isWord = (node: Node) =>
    isLoose(node) &&
    (typeof node === 'string' || node.tag === 'br' || (hasWords(node) && !holdsPicture(node)))
  const words = trim(children.filter(isWord))
  const others = children.filter((node) => !isWord(node))
  if (!words.some(hasWords) || others.length === 0) return children
  const caption = others.find((node) => typeof node === 'object' && node.tag === 'figcaption')
  if (typeof caption !== 'object') return [...others, { tag: 'figcaption', children: words }]
  caption.children.push(' ', ...words)
  return others
}

const holdsPicture = (node: Node): boolean =>
  typeof node === 'object' && (node.tag === 'img' || node.children.some(holdsPicture))

const codeOf = (cell: Node): Node | undefined =>
  typeof cell === 'object'
    ? cell.children.find((node) => typeof node === 'object' && node.tag === 'pre')
    : undefined
const linesIn = (node: Node): string =>
  typeof node === 'string' ? node : node.tag === 'br' ? '\n' : node.children.map(linesIn).join('')

/** Numbers without code beside them, or fewer or more than it has lines, are what a program reads or writes. */
function countsLines(numbers: string, code: string): boolean {
  const lines = numbers.trim().split('\n')
  // With a box around each line, there are empty ones between them, as in the code.
  const all = lines.filter((line) => line.trim()).map(Number)
  const lengthOf = (text: string) => text.split('\n').length
  return (
    all.length > 1 &&
    all.every((number, at) => number === (all[0] ?? 0) + at) &&
    /[^\d\s]/.test(code) &&
    lines.length >= lengthOf(code.trim()) &&
    lines.length <= lengthOf(code.replace(/\n$/, ''))
  )
}

/** Beside code, some blogs have a second cell that only counts its lines. */
function withoutLineNumbers(cells: Node[]): Node[] {
  const [numbers, code, more] = cells.flatMap((cell) => codeOf(cell) ?? [])
  if (!numbers || !code || more || !countsLines(linesIn(numbers), linesIn(code))) return cells
  return cells.filter((cell) => codeOf(cell) !== numbers)
}

/** Then all that is left of the table is the code. */
function codeIn(table: Element): Element | undefined {
  let at: Element = table
  while (table.tag === 'table' && at.tag !== 'pre') {
    const [only, more] = at.children.filter((node) => typeof node === 'object' || node.trim())
    if (more || typeof only !== 'object' || !/^(tr|td|pre)$/.test(only.tag)) return undefined
    at = only
  }
  return at.tag === 'pre' ? at : undefined
}

function trim(nodes: Node[]): Node[] {
  const isBlank = (node?: Node) => (typeof node === 'string' ? !node.trim() : node?.tag === 'br')
  let start = 0
  let end = nodes.length
  while (start < end && isBlank(nodes[start])) start++
  while (end > start && isBlank(nodes[end - 1])) end--
  return nodes.slice(start, end)
}
