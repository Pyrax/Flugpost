import type { Node } from './nodes.ts'
import { escapeHtml } from './text.ts'

const attributes = [
  'href',
  'src',
  'alt',
  'title',
  'lang',
  'start',
  'reversed',
  'width',
  'height',
  'linethickness',
  'id',
] as const
const empty = new Set(['br', 'hr', 'img'])

/** Writes the tree as HTML again. What the tree does not know, such as scripts, cannot come back. */
export const toHtml = (nodes: Node[]): string =>
  nodes
    .map((node) => {
      if (typeof node === 'string') return escapeHtml(node)
      const name = node.tag === 'embed' ? 'iframe' : node.tag
      const start = [
        name,
        !node.href && node.goal && `href="#${escapeHtml(encodeURIComponent(node.goal))}"`,
        ...attributes.flatMap((key) =>
          node[key] === undefined ? [] : `${key}="${escapeHtml(String(node[key]))}"`,
        ),
      ]
        .filter(Boolean)
        .join(' ')
      return empty.has(name) ? `<${start}>` : `<${start}>${toHtml(node.children)}</${name}>`
    })
    .join('')
