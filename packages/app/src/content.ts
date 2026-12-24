import type { ArticleRow, Node, Source } from '@flugpost/core'

/** What different sizes of one picture have in common: the file name without its size and ending. */
const pictureName = (url: string) => {
  const path = url.split(/[?#]/)[0] ?? url
  const name = (path.split('/').at(-1) ?? '')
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
