import { type Article, fromMarkdown, parseContent, toText } from '@flugpost/core'
import { shownText } from '@flugpost/core/content/whole'

/** Only the words that the page shows of an article. Import it when they are needed, because the parser is large. */
export const textOfArticle = (article: Article) => toText(parseContent(shownText(article)))
export const textOfMarkdown = (markdown: string) => toText(fromMarkdown(markdown))
