import { type Node, safeUrl } from '../content/nodes.ts'
import { toText } from '../content/text.ts'

/** Where people post links to talk about them, and what the page of such a discussion looks like. */
const communities: [name: string, page: RegExp][] = [
  ['Hacker News', /^https?:\/\/news\.ycombinator\.com\/item\?id=/],
  ['Reddit', /^https?:\/\/(?:\w+\.)?reddit\.com\/(?:\w+\/[^/]+\/)?comments\//],
  ['Lobsters', /^https?:\/\/lobste\.rs\/s\//],
]

/** The name of the community, when an address leads to a discussion there. */
export const communityOf = (url: string | null | undefined) =>
  communities.find(([, page]) => page.test(url ?? ''))?.[0]

/** Behind the address of a page can be the name of a place on it, or a mark for statistics. */
const pageOf = (url: string | null | undefined) =>
  url
    ?.replace(/^https?:\/\/(?:www\.)?/, '')
    .replace(/#.*|[?&]utm_[^#]*/g, '')
    .replace(/\/$/, '')
const siteOf = (url: string | null | undefined) => pageOf(url)?.replace(/[/?].*/, '')
/**
 * Many blogs name their own page, such as "https://blog.example/story/#comments". The address of the article may have
 * other marks for statistics or be a short one.
 */
const isOwnPage = (page: string | undefined, url: string | undefined) =>
  pageOf(page) === pageOf(url) || (page?.includes('#') && siteOf(page) === siteOf(url))

/** How hnrss.org, Hacker News, Lobsters and Reddit write these links and numbers, always at the end of a text. */
const toComments = /^(?:Comments URL: \S+|Comments|\[comments\])$/
const toArticle = /^(?:Article URL: \S+|\[link\])$/
const count = /^(?:Points|# Comments): \d+$/
const lastFew = 8

const nameOf = (node: Node) => toText([node]).trim()
/** Such a link is a paragraph of its own or stands in the last one, beside the name of who sent it. */
const partsOf = (nodes: Node[]) =>
  nodes.flatMap((node) => (typeof node === 'string' ? [] : [node, ...node.children]))
const addressIn = (node: Node): string | undefined =>
  typeof node === 'string' ? undefined : (node.href ?? node.children.map(addressIn).find(Boolean))

const linkCalled = (name: RegExp, nodes: Node[]) =>
  partsOf(nodes.slice(-lastFew))
    .filter((node) => name.test(nameOf(node)))
    .map((node) => safeUrl(addressIn(node)))
    .find(Boolean)

/**
 * Where an article is, and where people discuss it when that is another page. `named` is what the feed gives as the
 * address of the comments.
 */
export function waysOf(
  url: string | undefined,
  named: string | null | undefined,
  nodes: Node[],
): { url?: string; discussion?: string } {
  // Reddit links to its own page and has the article only in the text. Its pictures and films belong to that page.
  const elsewhere = communityOf(url) && linkCalled(/^\[link\]$/, nodes)
  if (elsewhere && !/^https?:\/\/(?:[\w-]+\.)*(?:reddit\.com|redd\.it)\//.test(elsewhere))
    return { url: elsewhere, discussion: url }
  const discussion = safeUrl(named) ?? linkCalled(toComments, nodes)
  return { url, discussion: isOwnPage(discussion, url) ? undefined : discussion }
}

/** A text without the lines that only lead where the links beside it lead, and without the numbers that come with them. */
export function withoutWays(nodes: Node[], ways: (string | null)[]): Node[] {
  const pages = new Set(ways.flatMap((url) => (url ? [pageOf(url)] : [])))
  const isWay = (node: Node) =>
    (toComments.test(nameOf(node)) || toArticle.test(nameOf(node))) &&
    pages.has(pageOf(addressIn(node)))
  const end = nodes.slice(-lastFew)
  if (!partsOf(end).some(isWay)) return nodes
  const rest = end.flatMap((node): Node[] => {
    if (isWay(node) || count.test(nameOf(node))) return []
    if (typeof node === 'string') return [node]
    const children = node.children.filter((child) => !isWay(child))
    if (children.length === node.children.length) return [node]
    const isEmpty = children.every((child) => typeof child === 'string' && !child.trim())
    return isEmpty ? [] : [{ ...node, children }]
  })
  // Below a question on Hacker News, a line stands between it and them.
  if (Object(rest.at(-1)).tag === 'hr') rest.pop()
  return [...nodes.slice(0, -lastFew), ...rest]
}
