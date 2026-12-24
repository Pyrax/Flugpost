import { escapeText } from '../content/markdown.ts'
import type { Context } from '../context.ts'
import { asHtml, asText } from './formats.ts'
import type { Item } from './types.ts'

/** The texts that services get, made from one item. */

export const cut = (text: string, length: number) =>
  text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text

/** The note comes first, because it is what the person thought. */
export const withNote = (item: Item) => [item.note, item.text, item.ai].filter(Boolean).join('\n\n')

/** The same for a message, which also has to say where an article comes from. Alerts say it in their text already. */
export const said = (item: Item) =>
  [
    item.note,
    [item.kind === 'article' && item.outlet, item.ai, item.text].filter(Boolean).join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')

/** Some services refuse a message when an address is longer than they expect. */
export const ifShort = (url: string | null | undefined, most: number) =>
  url && url.length <= most ? url : undefined

/** Cuts to a number of bytes, because some services count those. */
export function cutBytes(text: string, most: number): string {
  let kept = text
  for (let size = sizeOf(kept); size > most; size = sizeOf(kept))
    kept = kept.slice(0, Math.floor((kept.length * (most - 4)) / size))
  return kept === text ? text : `${kept.trimEnd()}…`
}
const sizeOf = (text: string) => new TextEncoder().encode(text).length

/** A message without formatting, for services that only know text. */
export const plain = (item: Item, length = 3000) =>
  [
    cut(item.kind === 'summary' ? asText(item.markdown) : said(item), length) || item.title,
    item.url,
  ]
    .filter(Boolean)
    .join('\n\n')

/** Where a tap on a message leads: to the article, or to the summary in Flugpost. */
export const linkOf = (item: Item, { host }: Context) =>
  item.url ??
  (host.url && (item.kind === 'summary' ? `${host.url}/#/summaries/${item.id}` : host.url))

export const linked = (item: Item) =>
  item.url
    ? `[${calm(item.title.replace(/[[\]]/g, ''))}](${item.url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`
    : calm(item.title)

/** Keeps a title from calling everyone in a channel or changing how the line looks. */
const calm = (title: string) => title.replace(/@(?=\w)/g, '@\u200b').replace(/([*_`~])/g, '\\$1')

/** For services that know neither Markdown nor plain text. */
export const toHtml = (item: Item) => asHtml(asMarkdown(item))

/** The Markdown of an article is mostly the outlet's own text, and then only the title can come from an AI. */
function aiNoteOf({ kind, ai, originalTitle, text, markdown }: Item): string | undefined {
  if (kind === 'summary' || !ai) return
  if (!markdown || markdown === text) return escapeText(ai)
  return originalTitle && escapeText(`AI title. Original title: ${originalTitle}`)
}

/** The article as Markdown with a link to where it came from. */
export const asMarkdown = (item: Item) =>
  [
    item.url &&
      `[${item.outlet || new URL(item.url).host}](${/[()\s]/.test(item.url) ? `<${item.url}>` : item.url})`,
    aiNoteOf(item),
    item.note && `> ${item.note.replace(/\n/g, '\n> ')}`,
    item.markdown || item.text,
  ]
    .filter(Boolean)
    .join('\n\n')

/** For the small space of a notification. A summary begins with what matters most, and a tap opens the rest. */
export const shortOf = (item: Item, length: number) =>
  cut(item.kind === 'summary' ? asText(item.markdown) : said(item), length) || item.title

/** What a chat shows below the linked title. Articles are short here, because everyone can open them. */
export const bodyOf = (item: Item, length: number) =>
  cut(item.kind === 'summary' ? item.markdown : said(item), length)

/** The same with its linked title above, as Markdown that is then written the way a chat wants it. */
export const messageOf = (item: Item, length: number) => {
  const title = withoutSigns(item.title)
  return `**${item.url ? `[${title}](<${item.url}>)` : title}**\n\n${markdownOf(item, length)}`
}

/** The text of an article is no Markdown, so its signs must not turn into any. */
export const markdownOf = (item: Item, length: number) =>
  item.kind === 'summary'
    ? cut(item.markdown, length)
    : withoutSigns(cut(said(item), length)).replace(/\n/g, '  \n')

export const withoutSigns = (text: string) => text.replace(/[\\`*_[\]<>#~|&]/g, '\\$&')

/** The same for services with a limit, such as GitHub. */
export const issueText = (item: Item) => cut(asMarkdown(item), 60_000)
