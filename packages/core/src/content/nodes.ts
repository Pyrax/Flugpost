import { Parser } from 'htmlparser2'
import { isSensible } from './nesting.ts'

/**
 * Article HTML is never shown as HTML. It is parsed into this small tree, which keeps only known tags and safe
 * attributes. The web app turns it into React elements and the phone app into Lynx elements, so markup from a feed
 * can never run as code.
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
  /** The size of a picture, so that its place is kept free before it has loaded. */
  width?: string
  height?: string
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
] as const
export type Tag = (typeof tags)[number]

const known = new Set<string>(tags)
const rename: Record<string, Tag> = {
  h1: 'h2',
  h5: 'h4',
  h6: 'h4',
  b: 'strong',
  i: 'em',
  cite: 'em',
  del: 's',
  strike: 's',
  kbd: 'code',
  samp: 'code',
  dl: 'ul',
  dt: 'li',
  dd: 'li',
  iframe: 'embed',
}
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
const dropped = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'math',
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
/** No article nests this far. Every step down costs room on the stack of the functions that walk the tree. */
const deepest = 60
const voids = new Set<string>(['br', 'hr', 'img', 'embed'])
/** Longer than any article. */
const longest = 2_000_000

/** `mayShow` decides about the address of each picture and sound. */
export function parseContent(
  source: string,
  baseUrl?: string | null,
  mayShow: (url: string) => boolean = () => true,
): Node[] {
  const text = source.slice(0, longest)
  // What is nested to keep this app busy is shown as plain text.
  const html = isSensible(text, 250, 200_000) ? text : text.replace(/<[^<>]*>?/g, ' ')
  const root: Element = { tag: 'p', children: [] }
  const stack: { name: string; element: Element }[] = [{ name: '', element: root }]
  let skipping = 0
  const top = () => (stack[stack.length - 1] as { element: Element }).element

  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (skipping > 0 || dropped.has(name)) {
          skipping++
          return
        }
        const tag = rename[name] ?? (known.has(name) ? (name as Tag) : undefined)
        if (!tag) {
          if (wrappers.has(name)) top().children.push('\n\n')
          stack.push({ name, element: top() })
          return
        }
        // WordPress sends each emoji as a picture and keeps the sign itself in its description.
        if (tag === 'img' && attributes.alt && /\bwp-smiley\b/.test(attributes.class ?? '')) {
          top().children.push(attributes.alt)
          stack.push({ name, element: top() })
          return
        }
        const built = build(tag, attributes, baseUrl)
        const element = built?.src && !mayShow(built.src) ? undefined : built
        if (element) top().children.push(element)
        const isOpen = element && !voids.has(tag) && stack.length < deepest
        stack.push({ name, element: isOpen ? element : top() })
      },
      ontext(text) {
        if (skipping === 0) top().children.push(text)
      },
      onclosetag(name) {
        if (skipping > 0) {
          skipping--
          return
        }
        if (stack.length > 1) stack.pop()
        if (wrappers.has(name)) top().children.push('\n\n')
      },
    },
    { decodeEntities: true, lowerCaseTags: true },
  )
  parser.write(html)
  parser.end()
  return paragraphs(root.children)
}

function build(
  tag: Tag,
  attributes: Record<string, string>,
  baseUrl?: string | null,
): Element | undefined {
  const element: Element = { tag, children: [] }
  if (tag === 'a') {
    const href = safeUrl(attributes.href, baseUrl, ['http:', 'https:', 'mailto:'])
    if (href) element.href = href
  }
  if (tag === 'img') {
    if (attributes.width === '1' || attributes.height === '1') return undefined // tracking pixel
    const lazy =
      attributes['data-src'] ?? attributes['data-lazy-src'] ?? attributes['data-original']
    const src =
      safeUrl(lazy ?? attributes.src, baseUrl) ?? safeUrl(largest(attributes.srcset), baseUrl)
    if (!src) return undefined
    element.src = src
    if (attributes.alt) element.alt = attributes.alt
    if (attributes.title) element.title = attributes.title
    const { width = '', height = '' } = attributes
    if (isSize(width) && isSize(height)) Object.assign(element, { width, height })
  }
  if (tag === 'video' || tag === 'audio' || tag === 'embed') {
    const src = safeUrl(attributes.src, baseUrl)
    if (!src && tag === 'embed') return undefined
    if (src) element.src = src
  }
  if (attributes.lang) element.lang = attributes.lang
  return element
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
      const [head = '', ...rest] = node.split(/\n\s*\n/)
      if (head) inline.push(head)
      for (const part of rest) {
        flush()
        if (part) inline.push(part)
      }
    } else if (node.tag === 'br' && isBreak(nodes[index + 1])) {
      flush()
    } else if (
      blocks.has(node.tag) ||
      (node.tag === 'img' && inline.every((n) => typeof n === 'string' && !n.trim()))
    ) {
      flush()
      const block = clean(node)
      if (block) result.push(block)
    } else {
      inline.push(node)
    }
  }
  flush()
  return result
}

const isBreak = (node?: Node) => typeof node === 'object' && node.tag === 'br'

function clean(node: Element): Element | undefined {
  if (node.tag === 'blockquote' || node.tag === 'li' || node.tag === 'td') {
    const children = paragraphs(node.children)
    const only = children[0]
    node.children =
      children.length === 1 && typeof only === 'object' && only.tag === 'p'
        ? only.children
        : children
  } else if (node.tag === 'pre') {
    return node.children.length ? node : undefined
  } else {
    node.children = trim(
      node.children.flatMap((child): Node[] => {
        if (typeof child === 'string') return [child]
        const cleaned =
          blocks.has(child.tag) || child.tag === 'li' || child.tag === 'tr' ? clean(child) : child
        return cleaned ? [cleaned] : []
      }),
    )
  }
  const empty = node.children.length === 0 && !node.src && node.tag !== 'hr'
  return empty ? undefined : node
}

function trim(nodes: Node[]): Node[] {
  const isBlank = (node?: Node) => (typeof node === 'string' ? !node.trim() : node?.tag === 'br')
  let start = 0
  let end = nodes.length
  while (start < end && isBlank(nodes[start])) start++
  while (end > start && isBlank(nodes[end - 1])) end--
  return nodes.slice(start, end)
}
