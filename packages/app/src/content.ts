import type { Node, Source } from '@flugpost/core'

const pathname = (url: string) => {
  try {
    return new URL(url).pathname
  } catch {
    return url
  }
}

/** Many articles start with the photo that is already shown above the title. */
export function withoutImage(nodes: Node[], url: string): Node[] {
  const path = pathname(url)
  const isSame = (node: Node | undefined): boolean =>
    typeof node === 'object' &&
    ((node.tag === 'img' && Boolean(node.src) && pathname(node.src ?? '') === path) ||
      (['figure', 'p', 'a'].includes(node.tag) &&
        node.children.length <= 2 &&
        isSame(node.children.find((child) => typeof child === 'object'))))
  const at = nodes.slice(0, 3).findIndex(isSame)
  return at < 0 ? nodes : nodes.filter((_, index) => index !== at)
}

/** The content parser only lets web addresses pass, so links inside the app travel under two reserved names. */
export const linkCitations = (text: string, sources: Source[]) =>
  text
    .replace(
      /\]\(article:([^)\s]+)\)/g,
      (_, id) => `](https://article.invalid/${encodeURIComponent(id)})`,
    )
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (match, list: string) => {
      const numbers = list.split(',').map((entry) => Number(entry.trim()))
      return numbers.every((entry) => sources[entry - 1])
        ? numbers.map((entry) => `[${entry}](https://cite.invalid/${entry})`).join('')
        : match
    })

/** Where a link in a text by AI leads: to a source, to another article, or nowhere the AI made up. */
export function readLink(
  href: string,
  sources: Source[],
): { article: string; source?: Source } | undefined {
  const cite = href.match(/^https:\/\/cite\.invalid\/(\d+)$/)?.[1]
  const source = cite ? sources[Number(cite) - 1] : undefined
  if (source) return { article: source.id, source }
  const article = href.match(/^https:\/\/article\.invalid\/(.+)$/)?.[1]
  return article ? { article: decodeURIComponent(article) } : undefined
}
