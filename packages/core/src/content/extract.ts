import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { parseContent } from './nodes.ts'
import { countWords, toText } from './text.ts'

const authorBlocks = ['author', 'byline', 'contributor', 'newsletter-signup']
  .flatMap((name) => [`[class*="${name}" i]`, `[data-testid*="${name}" i]`])
  .join(',')

/** Closed on their own by the next one, so pages often leave out their end. */
const loose = new Set(['p', 'li', 'dt', 'dd', 'tr', 'td', 'th', 'option', 'tbody', 'thead'])
const voids = new Set(
  'area base br col embed hr img input link meta param source track wbr path circle rect'.split(
    ' ',
  ),
)

/** Finding the article takes far longer for each step down, so a page made for it could keep a server busy. */
function isSensible(html: string): boolean {
  let depth = 0
  let count = 0
  for (const [, slash, name = ''] of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)/gi)) {
    if (++count > 60_000) return false
    const tag = name.toLowerCase()
    if (loose.has(tag) || voids.has(tag)) continue
    if (slash) depth = Math.max(0, depth - 1)
    else if (++depth > 120) return false
  }
  return true
}

/** Finds the article in a web page and leaves out menus, ads and comments. */
export function extractArticle(
  html: string,
  url: string,
): { html: string; words: number } | undefined {
  if (!isSensible(html)) return undefined
  try {
    const { document } = parseHTML(html)
    if (!document.querySelector('base')) {
      const base = document.createElement('base')
      base.setAttribute('href', url)
      document.head?.append(base)
    }
    // Portraits and short biographies of authors would otherwise open many articles.
    for (const block of document.querySelectorAll(authorBlocks))
      if ((block.textContent?.length ?? 0) < 500 && !block.querySelector('h1')) block.remove()
    const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse()
    if (!article?.content) return undefined
    return { html: article.content, words: countWords(toText(parseContent(article.content, url))) }
  } catch {
    return undefined
  }
}
