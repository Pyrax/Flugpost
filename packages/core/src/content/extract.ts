import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { isSensible } from './nesting.ts'
import { parseContent } from './nodes.ts'
import { countWords, escapeHtml, toText } from './text.ts'

const authorBlocks = ['author', 'byline', 'contributor', 'newsletter-signup']
  .flatMap((name) => [`[class*="${name}" i]`, `[data-testid*="${name}" i]`])
  .join(',')

/** A heading that repeats the title is left out. By itself, Readability finds words only in Latin letters. */
const { REGEXPS } = Readability.prototype as unknown as { REGEXPS: Record<string, RegExp> }
REGEXPS.tokenize = /[^\p{L}\p{M}\p{N}]+/u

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
    // Links to a place on the page stay such ones, also when the feed knows the page by another address.
    const page = `href="${escapeHtml(new URL(url).href.replace(/#.*/, ''))}#`
    const content = article.content.replaceAll(page, 'href="#')
    return { html: content, words: countWords(toText(parseContent(content, url))) }
  } catch {
    return undefined
  }
}
