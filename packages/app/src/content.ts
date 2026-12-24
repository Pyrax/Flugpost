import type { ArticleRow, Node, Source } from '@flugpost/core'

/** What different sizes of one picture have in common: the file name without its size and ending. */
const pictureName = (url: string) => {
  const path = url.split(/[?#]/)[0] ?? url
  const name = (path.split('/').at(-1) ?? '')
    .replace(/\.\w{3,4}$/, '')
    .replace(/([-_@](\d{2,4}x\d{2,4}|\d{2,4}[wpx]?|\dx|scaled|large|medium|small|thumb))+$/i, '')
  return name.length > 5 ? name : path
}

/** The language of an original text, so that it is read out and broken into lines correctly. */
export const langOf = (article: ArticleRow, part?: 'title' | 'excerpt') =>
  (part && article.ai[part] ? undefined : article.lang) || undefined

/** Many articles start with the photo that is already shown above the title. */
export function withoutImage(nodes: Node[], url: string): Node[] {
  const name = pictureName(url)
  const isSame = (node: Node | undefined): boolean =>
    typeof node === 'object' &&
    ((node.tag === 'img' && Boolean(node.src) && pictureName(node.src ?? '') === name) ||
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
