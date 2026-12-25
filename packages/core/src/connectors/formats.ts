import { fromMarkdown } from '../content/markdown.ts'
import { type Element, isBlock, type Node } from '../content/nodes.ts'
import { escapeHtml } from '../content/text.ts'

/**
 * Every service writes bold text and links in its own way. The Markdown of an item becomes the same safe tree that the
 * app shows, and each function here writes that tree in one of those ways. Nothing from the web gets through as markup.
 */

type Inline = (tag: Element['tag'], text: string, node: Element) => string

/** Between the rows and items there is only the space that the source was written with. */
const isElement = (node: Node) => typeof node === 'object'

const lines = (nodes: Node[], inline: Inline, safe: (text: string) => string): string => {
  const words = (node: Node): string => {
    if (typeof node === 'string') return safe(node.replace(/\s+/g, ' '))
    if (node.tag === 'br') return '\n'
    if (node.tag === 'img') return ''
    return inline(node.tag, node.children.map(words).join(''), node)
  }
  const line = (nodes: Node[], pad: string) => {
    const text = nodes.map(words).join('').trim()
    return text && pad + text.replaceAll('\n', `\n${pad}`)
  }
  /** An item or a quote holds either words or whole paragraphs. */
  const inside = (children: Node[], pad: string) =>
    children.some(isBlock) ? stacked(children, pad) : line(children, pad)
  const stacked = (nodes: Node[], pad: string): string =>
    nodes
      .map((node) => block(node, pad))
      .filter(Boolean)
      .join('\n')
  const block = (node: Node, pad = ''): string => {
    if (typeof node === 'string') return line([node], pad)
    const { tag, children, start = 1 } = node
    switch (tag) {
      case 'ul':
      case 'ol':
        return children
          .filter(isElement)
          .map((item, index) => {
            const mark = tag === 'ol' ? `${start + index}.` : '•'
            return `${pad}${mark} ${inside(item.children, `${pad}   `).trimStart()}`
          })
          .join('\n')
      case 'blockquote':
        return inside(children, pad)
      case 'figure':
        return stacked(children, pad)
      case 'pre':
        // Spaces before its lines would become a part of the code.
        return inline(tag, safe(wordsOf(children)).trim(), node)
      case 'tr':
        return (
          pad +
          children
            .filter(isElement)
            .map((cell) => words(cell).trim())
            .join(' | ')
        )
      case 'table':
        return stacked(children.filter(isElement), pad)
      default:
        return line([node], pad)
    }
  }
  return nodes
    .map((node) => block(node))
    .filter(Boolean)
    .join('\n\n')
}

const wordsOf = (nodes: Node[]): string =>
  nodes.map((node) => (typeof node === 'string' ? node : wordsOf(node.children))).join('')

/** Chats decode these three and show every other code as it is. */
export const escapeMarkup = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const isStrong = (tag: string) => /^(strong|h\d)$/.test(tag)
/** A mark around a space at the edge would not be read as a mark. */
const around = (mark: string, text: string, gap = '') =>
  text.trim() ? text.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${gap}${mark}$2${mark}${gap}$3`) : text

/** For services that only know text. Links stand behind their words. */
export const asText = (markdown: string) =>
  lines(
    fromMarkdown(markdown),
    (tag, text, { href }) =>
      tag === 'a' && href && !text.includes(href) ? `${text} (${href})` : text,
    (text) => text,
  )

/** Telegram knows a handful of tags and refuses everything else. */
export const asTelegram = (markdown: string) =>
  lines(
    fromMarkdown(markdown),
    (tag, text, { href }) => {
      if (tag === 'a' && href) return `<a href="${escapeHtml(href)}">${text}</a>`
      if (isStrong(tag)) return `<b>${text}</b>`
      const name = { em: 'i', s: 's', code: 'code', pre: 'pre' }[tag as string]
      return name ? `<${name}>${text}</${name}>` : text
    },
    escapeMarkup,
  )

/** Bold text ends at the first star. An invisible space in its place keeps the signs beside it apart. */
const withoutStars = (text: string) =>
  text
    .replace(/(?<=[^\s\u200b*])\u200b?\*+\u200b?(?=[^\s\u200b*])/g, '\u200b')
    .replace(/\u200b?\*+\u200b?/g, '')

const chat = (markdown: string, safe: (text: string) => string, gap = '') =>
  lines(
    fromMarkdown(markdown),
    (tag, text, { href }) => {
      if (tag === 'a' && href)
        return `<${href.replace(/[|>]/g, encodeURIComponent)}|${text.replaceAll('|', '¦')}>`
      if (isStrong(tag)) return around('*', withoutStars(text), gap)
      if (tag === 'em') return around('_', text, gap)
      if (tag === 's') return around('~', text, gap)
      if (tag === 'code') return `\`${text}\``
      if (tag === 'pre') return `\`\`\`${text}\`\`\``
      return text
    },
    safe,
  )

/** Slack reads a mark only at the edge of a word. An invisible space makes one, as Japanese and Chinese have none. */
export const asSlack = (markdown: string) =>
  chat(markdown, escapeMarkup, '\u200b').replace(/(^|\s)\u200b|\u200b(?=\s|$)/gm, '$1')
/** Google Chat shows codes such as &lt; as they are, but would call everyone for <users/all>. */
export const asGoogleChat = (markdown: string) =>
  chat(markdown, (text) => text).replace(/<(?=users?\/)/gi, '‹')

/** Below a paragraph between its items, a list goes on with the next number. */
const opened = ({ tag, start }: Element) =>
  tag === 'ol' && start !== undefined ? `<ol start="${start}">` : `<${tag}>`

/** HTML for wikis, mails and chats. Every tag is closed, because some of them read XML. */
export function asHtml(markdown: string): string {
  const write = (node: Node): string => {
    if (typeof node === 'string') return escapeMarkup(node)
    const { tag, children, href, src, alt } = node
    if (tag === 'br' || tag === 'hr') return `<${tag} />`
    if (tag === 'img')
      return `<img src="${escapeHtml(src ?? '')}" alt="${escapeHtml(alt ?? '')}" />`
    const inner = children.map(write).join('')
    if (tag === 'video' || tag === 'audio' || tag === 'embed')
      return src ? `<p><a href="${escapeHtml(src)}">${escapeHtml(src)}</a></p>` : ''
    if (tag === 'a') return href ? `<a href="${escapeHtml(href)}">${inner}</a>` : inner
    if (tag === 'figure') return children.map((child) => `<p>${write(child)}</p>`).join('')
    if (tag === 'figcaption') return `<em>${inner}</em>`
    return `${opened(node)}${inner}</${tag}>`
  }
  return fromMarkdown(markdown).map(write).join('\n')
}

/** Cards of Microsoft Teams know links, lists and bold text, but no headings. */
export const withoutHeadings = (markdown: string) =>
  markdown.replace(/^#{1,6}\s+(.+)$/gm, (_, text: string) => `**${text.replaceAll('**', '')}**`)

/** Changes a text but leaves blocks of code in it as they are. */
export const outsideCode = (markdown: string, change: (part: string) => string) =>
  markdown
    .split(/(^`{3,}[\s\S]*?^`{3,}$)/m)
    // Every second part is code.
    .map((part, index) => (index % 2 ? part : change(part)))
    .join('')
