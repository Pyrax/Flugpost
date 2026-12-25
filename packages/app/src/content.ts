import { type ArticleRow, countWords, type Node, type Source } from '@flugpost/core'
import { number, t } from './language.ts'
import { decode, parseRoute, pathOf, type Route } from './route.ts'

/** What different sizes of one picture have in common: the file name without its size and ending. */
const pictureName = (url: string) => {
  const path = url.split(/[?#]/)[0] ?? url
  // Substack writes the address of a picture into another one.
  const name = (path.split(/\/|%2F/i).at(-1) ?? '')
    .replace(/\.\w{3,4}$/, '')
    .replace(/([-_@](\d{2,4}x\d{2,4}|\d{2,4}[wpx]?|\dx|scaled|large|medium|small|thumb))+$/i, '')
  return name.length > 5 ? name : path
}

const common = Object.entries({
  en: 'the and of is that for with was are this from have',
  de: 'der die und das ist nicht mit für auf ein eine von',
  fr: 'le les des est une dans que pour sur pas avec du',
  es: 'el los las que del una por con para se es más',
}).map(([lang, words]) => ({ lang, words: new Set(words.split(' ')) }))

/** Many feeds do not say in which language they write, and an AI may have written in another one. */
export function guessLanguage(text: string): string | undefined {
  const words = text
    .toLowerCase()
    .slice(0, 3000)
    .split(/[^\p{L}]+/u)
  const [best, second] = common
    .map(({ lang, words: known }) => ({
      lang,
      count: words.filter((word) => known.has(word)).length,
    }))
    .sort((a, b) => b.count - a.count)
  return best &&
    best.count > Math.max(1, words.length / 25) &&
    best.count > 1.5 * (second?.count ?? 0)
    ? best.lang
    : undefined
}

/** The language of a text, so that it is read out and broken into lines correctly. */
export function langOf(article: ArticleRow, part?: 'title' | 'excerpt'): string | undefined {
  const { title, excerpt, ai, lang } = article
  // What an AI wrote says nothing about the language of the original.
  const isByAi = part && ai[part]
  const text = isByAi ? article[part] : `${ai.title ? '' : title} ${ai.excerpt ? '' : excerpt}`
  return guessLanguage(text) || (isByAi ? undefined : lang) || undefined
}

const hasSpaces = (text: string) => !/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(text)

/** 420 to 130 words, 69% shorter. */
export function lengthChange(before: string, after: string): string {
  const [a, b] = [countWords(before), countWords(after)]
  const words = t('{a} to {b} words', { a: number(a), b: number(b) })
  // Between languages with and without spaces, a percentage says nothing about the length.
  if (a === 0 || a === b || hasSpaces(before) !== hasSpaces(after)) return words
  const percent = Math.round((Math.abs(b - a) / a) * 100)
  return `${words}, ${t(b < a ? '{n}% shorter' : '{n}% longer', { n: number(percent) })}`
}

/** What a list says below a title. A post without one is called like its first words, so only the others follow. */
export function wordsBelow({ title, excerpt }: Pick<ArticleRow, 'title' | 'excerpt'>): string {
  const start = title.replace(/…$/, '')
  if (!excerpt.startsWith(start)) return excerpt
  const rest = excerpt.slice(start.length).trim()
  return title.endsWith('…') || !rest ? rest : excerpt
}

const isBlank = (node: Node) => (typeof node === 'string' ? !node.trim() : node.tag === 'br')

/** Many articles start with the photo that is already shown above the title. The words beside it stay. */
export function withoutImage(nodes: Node[], url: string): Node[] {
  const name = pictureName(url)
  const isSame = (node: Node | undefined): boolean =>
    typeof node === 'object' &&
    ((node.tag === 'img' && Boolean(node.src) && pictureName(node.src ?? '') === name) ||
      (['figure', 'a'].includes(node.tag) && isAlone(node.children)))
  /** The photo, and at most its caption. */
  const isAlone = (children: Node[]) =>
    children.filter((child) => !isBlank(child)).length <= 2 &&
    isSame(children.find((child) => typeof child === 'object'))
  const photoIn = (node: Node) =>
    typeof node === 'object' && node.tag === 'p'
      ? node.children.find((child) => typeof child === 'object')
      : node
  const at = nodes.slice(0, 3).findIndex((node) => isSame(photoIn(node)))
  const block = nodes[at]
  if (typeof block !== 'object') return nodes
  const words = block.children.filter((child) => child !== photoIn(block))
  const start = block.tag === 'p' ? words.findIndex((child) => !isBlank(child)) : -1
  return nodes.toSpliced(at, 1, ...(start < 0 ? [] : [{ ...block, children: words.slice(start) }]))
}

/** The content parser only lets web addresses pass, so links inside the app travel under reserved names. */
export const linkCitations = (text: string, sources: Source[]) =>
  text
    .replace(
      /\]\((article|page):([^)\s]+)\)/g,
      (_, kind, id) => `](https://${kind}.invalid/${encodeURIComponent(id.toWellFormed())})`,
    )
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (match, list: string, at: number, whole) => {
      const numbers = list.split(',').map((entry) => Number(entry.trim()))
      if (!numbers.every((entry) => sources[entry - 1])) return match
      const links = numbers.map((entry) => `[${entry}](https://cite.invalid/${entry})`).join(' ')
      // Each number becomes a name, and names need a space between them.
      return /[^\s(]/.test(whole.charAt(at - 1)) ? ` ${links}` : links
    })

/** Where a link in a text by AI leads: to a source, another article or a page, and nowhere the AI made up. */
export function readLink(
  href: string,
  sources: Source[],
): { article: string; source?: Source } | { page: Route } | undefined {
  const [, kind, name = ''] = href.match(/^https:\/\/(cite|article|page)\.invalid\/(.+)$/) ?? []
  const target = decode(name)
  if (kind === 'article') return { article: target }
  if (kind === 'page') {
    const page = parseRoute(target)
    // An unknown page would lead to Home.
    return pathOf(page) === `#/${target}` ? { page } : undefined
  }
  const source = sources[Number(target) - 1]
  return source && { article: source.id, source }
}
