import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { parseContent } from './nodes.ts'
import { countWords, toText } from './text.ts'

/** Finds the article in a web page and leaves out menus, ads and comments. */
export function extractArticle(
  html: string,
  url: string,
): { html: string; words: number } | undefined {
  try {
    const { document } = parseHTML(html)
    if (!document.querySelector('base')) {
      const base = document.createElement('base')
      base.setAttribute('href', url)
      document.head?.append(base)
    }
    const article = new Readability(document as unknown as Document, { charThreshold: 200 }).parse()
    if (!article?.content) return undefined
    return { html: article.content, words: countWords(toText(parseContent(article.content, url))) }
  } catch {
    return undefined
  }
}
