import { escapeText, withoutPreviews } from '../content/markdown.ts'
import { withLines } from '../content/note.ts'
import { asWords, titleToLine } from '../content/text.ts'
import type { Context } from '../context.ts'
import { asHtml, asText } from './formats.ts'
import type { Item } from './types.ts'

/** The texts that services get, made from one item. */

export const cut = (text: string, length: number) =>
  text.length > length ? `${whole(text.slice(0, length - 1)).trimEnd()}…` : text

/** Many signs, such as an emoji, are two characters. Most services refuse a text that ends with half of one. */
const whole = (text: string) => text.replace(/[\ud800-\udbff]$/, '')

/** Everything that is there, with an empty line between. */
export const paragraphs = (...parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join('\n\n')

/** The note comes first, because it is what the person thought. */
export const withNote = (item: Item) => paragraphs(item.note, item.text, item.ai)

/** The same for a message, which also has to say where an article comes from. Alerts say it in their text already. */
export const said = (item: Item) =>
  paragraphs(
    item.note,
    [item.kind === 'article' && item.outlet, item.ai, item.text].filter(Boolean).join('\n'),
  )

/** Some services refuse a message when an address is longer than they expect. */
export const ifShort = (url: string | null | undefined, most: number) =>
  url && url.length <= most ? url : undefined

/** Cuts to a number of bytes, because some services count those. */
export function cutBytes(text: string, most: number): string {
  let kept = text
  for (let size = sizeOf(kept); size > most && kept; size = sizeOf(kept))
    kept = whole(kept.slice(0, Math.max(0, Math.floor((kept.length * (most - 4)) / size))))
  return kept === text ? text : `${kept.trimEnd()}…`
}
export const sizeOf = (text: string) => new TextEncoder().encode(text).length

/** A message without formatting, for services that only know text. */
export const plain = (item: Item, length = 3000) => paragraphs(shortOf(item, length), item.url)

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
  paragraphs(
    item.url &&
      `[${item.outlet || new URL(item.url).host}](${/[()\s]/.test(item.url) ? `<${item.url}>` : item.url})`,
    aiNoteOf(item),
    item.note && `> ${withLines(item.note).replace(/\n/g, '\n> ')}`,
    item.markdown || item.text,
  )

/** For the small space of a notification. A summary begins with what matters most, and a tap opens the rest. */
export const shortOf = (item: Item, length: number) =>
  cut(item.kind === 'summary' ? asText(item.markdown) : said(item), length) || item.title

/** What a chat shows below the linked title. Articles are short here, because everyone can open them. */
export const bodyOf = (item: Item, length: number) =>
  item.kind === 'summary' ? cutLines(item.markdown, length) : withoutList(cut(said(item), length))

/** The same for chats that know no HTML. They need no code for a < and would show it. */
export const chatBodyOf = (item: Item, length: number) =>
  bodyOf(
    item.kind === 'summary' ? { ...item, markdown: item.markdown.replaceAll('&lt;', '<') } : item,
    length,
  )

/** Cut inside a link, a summary would end in raw signs or a dead address. So it ends after a whole line. */
const cutLines = (markdown: string, length: number) => {
  if (markdown.length <= length) return markdown
  const start = cut(markdown, length - 3)
  const lines = start.replace(/\n[^\n]*$/, '')
  // One very long paragraph must not disappear as a whole.
  return lines.length > length / 2 ? `${lines}\n\n…` : start
}

/** Headlines such as "2. Bundesliga" would become one list that counts on from the first. With this space they stay. */
const withoutList = (text: string) => text.replace(/^(\s*\d+[.)])[ \t]/gm, '$1\u00a0')

/** The same with its linked title above, as Markdown that is then written the way a chat wants it. */
export const messageOf = (item: Item, length: number) => {
  const title = withoutSigns(item.title)
  return `**${item.url ? `[${title}](<${item.url}>)` : title}**\n\n${markdownOf(item, length)}`
}

/** The text of an article is no Markdown, so its signs must not turn into any. */
export const markdownOf = (item: Item, length: number) =>
  item.kind === 'summary'
    ? bodyOf(item, length)
    : withoutSigns(bodyOf(item, length)).replace(/\n/g, '  \n')

/** Addresses keep their signs, because a backslash would become a part of them. An & only matters in codes such as &amp;. */
export const withoutSigns = (text: string) =>
  text.replace(/https?:\/\/[^\s\\`*[\]<>|]+|[\\`*_[\]<>#~|]|&(?=#?\w+;)/g, (found) =>
    found.length > 1 ? found : `\\${found}`,
  )

/** Nobody is called by a name in an article. Rocket.Chat even refuses @all from a bot. Addresses stay as they are. */
export const withoutCalls = (text: string) => text.replace(/(^|[^\w/.=])@(?=\w)/g, '$1@\u200b')

/** One or more lines by an AI. A tag or a code such as &#46; would only show later what it hides. */
const linesAsWords = (text: string) =>
  text
    .split('\n')
    .map((line) => asWords(titleToLine(line)))
    .join('\n')

/** The same for a title. In a link it loses its brackets, and b.[example would be an address again. */
function titleAsWords(title: string): string {
  const bare = title.replace(/[[\]]/g, '')
  const words = linesAsWords(bare)
  return words.includes('\u200b') ? words : linesAsWords(title)
}

/** The links below a summary lead to its sources and come from their feeds, so they stay. */
function summaryAsWords(markdown: string): string {
  const end = markdown.lastIndexOf('\n\n## Sources\n')
  if (end < 0) return withoutPreviews(markdown)
  const parts = markdown.slice(end).split(/(\]\((?<=(?<!\\)(?:\\\\)*\]\()\S+)/)
  const sources = parts.map((part, index) => (index % 2 === 0 ? asWords(part) : part))
  return withoutPreviews(markdown.slice(0, end)) + sources.join('')
}

/** An item for programs that open each address in a message by themselves, see `asWords`. */
export function forPreviews(item: Item): Item {
  const { kind, ai = '', title, originalTitle, text, markdown } = item
  if (kind === 'summary') return { ...item, markdown: summaryAsWords(markdown) }
  // News are the titles and teasers of several articles, and any of them can be by an AI.
  const isByAi = kind === 'news' || /^AI (title and )?summary/.test(ai)
  const words = isByAi ? linesAsWords(text) : text
  return {
    ...item,
    title: originalTitle === undefined ? title : titleAsWords(title),
    text: words,
    // Anything but the same teaser is by the outlet.
    markdown: isByAi && markdown === text ? escapeText(words) : markdown,
  }
}

/**
 * A name in an article would call a stranger, and a number would point to an issue that has nothing to do with it.
 * A line such as "/invite_email" would be an order that GitLab carries out with the rights of the person. Only a whole row
 * of ` begins code, because to try each part of an endless one takes minutes.
 */
export const quiet = (text: string) =>
  text.replace(
    /(?<![\\`])(?:(`{3,99})(?!`)[\s\S]*?\1|(`{1,99})(?!`).*?\2)|^\/(?=[a-z])|(^|[^\w/`&=?.-])(@(?=\w)|#(?=\d))/gim,
    (found, fence?: string, code?: string) =>
      fence || code ? found : found === '/' ? '\\/' : `${found}\u200b`,
  )

/** The same for issues. What the person wrote themselves stays as it is. */
export const issueText = (item: Item) =>
  cut(
    asMarkdown({
      ...item,
      text: quiet(item.text),
      markdown: quiet(item.markdown),
      ai: item.ai && quiet(item.ai),
      originalTitle: item.originalTitle && quiet(item.originalTitle),
    }),
    60_000,
  )
