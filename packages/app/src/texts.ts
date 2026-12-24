import { fromMarkdown, parseContent, toText } from '@flugpost/core'

/** Only the words of an article. Import it when they are needed, because the parser is large. */
export const textOfHtml = (html: string) => toText(parseContent(html))
export const textOfMarkdown = (markdown: string) => toText(fromMarkdown(markdown))
