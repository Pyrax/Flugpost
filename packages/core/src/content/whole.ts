import { toHtml } from './html.ts'
import { type Element, type Node, parseContent } from './nodes.ts'
import { countWords, toText } from './text.ts'
import { hasNumber, timesIn, wordsOf } from './times.ts'

/** Below this many words, a feed most likely sends only the beginning of its articles. */
export const teaserWords = 120

/** Films and sound stay what they are. */
export const isMedia = (url: string) =>
  /\/\/([\w-]+\.)*(youtube\.com|youtu\.be|vimeo\.com)\//.test(url)

interface Texts {
  content: string
  full: string | null
  /** The feed changed the article after its whole text was loaded. */
  isOutdated: boolean
  /** Words of the text that counts now. */
  words: number
}

/**
 * The text of an article. After a correction, an old whole text is still better than a teaser, because the website
 * may no longer have it.
 */
export const textOf = ({ content, full, isOutdated, words }: Texts): string =>
  full !== null && (!isOutdated || words < teaserWords) ? full : content

/** The same choice within a statement. */
export const isFullText = (a: string) =>
  `(${a}.full_content IS NOT NULL AND (${a}.full_outdated <> 1 OR ${a}.words < ${teaserWords}))`

/** Whether `words` is only about a teaser that was edited, although the whole text from before still counts. */
export const isUncounted = (a: string) =>
  `(${a}.full_content IS NOT NULL AND ${a}.words < ${teaserWords})`

/** Only letters and digits count, so other quotation marks or a link in between make no difference. */
const lettersOf = (nodes: Node[]) =>
  toText(nodes)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** Some feeds and websites say the title once more above the text, at times below the date or the topic. */
export function withoutTitle(nodes: Node[], title: string): Node[] {
  const isTitle = (node: Node) =>
    typeof node === 'object' && /^h\d$/.test(node.tag) && lettersOf([node]) === lettersOf([title])
  const at = nodes.slice(0, 4).findIndex(isTitle)
  return at < 0 ? nodes : nodes.toSpliced(at, 1)
}

const silent = new Set<Element['tag']>(['figure', 'img', 'video', 'audio', 'embed', 'hr', 'table'])
const isSilent = (node: Node) => typeof node !== 'string' && silent.has(node.tag)
/** Whether a picture, a player or a table is in it. */
export const showsMore = (node: Node): boolean =>
  typeof node !== 'string' && (silent.has(node.tag) || node.children.some(showsMore))

const players = new Set<Element['tag']>(['video', 'audio', 'embed'])
const playersIn = (nodes: Node[]): Element[] =>
  nodes.flatMap((node) =>
    typeof node === 'string' ? [] : players.has(node.tag) ? [node] : playersIn(node.children),
  )
/** The same film can have other options at the end of its address. */
const fileOf = ({ src }: Element) => src?.split('?')[0]

/** The players that another version of the text does not have. */
export function playersOnlyIn(nodes: Node[], other: Node[]): Element[] {
  const files = new Set(playersIn(other).map(fileOf))
  return playersIn(nodes).filter((node) => !files.has(fileOf(node)))
}

const hasPlayer = (node: Node) => playersIn([node]).length > 0

/** The same text without these players, and without what held nothing else. */
function withoutPlayers(nodes: Node[], files: Set<string | undefined>): Node[] {
  if (files.size === 0) return nodes
  return nodes.flatMap((node) => {
    if (typeof node === 'string' || !hasPlayer(node)) return [node]
    if (players.has(node.tag)) return files.has(fileOf(node)) ? [] : [node]
    const children = withoutPlayers(node.children, files)
    return children.length > 0 ? [{ ...node, children }] : []
  })
}

/** Above the first line, many websites have the date, the place or the topic in a few words. */
function withoutLead(nodes: Node[], known: string): { lead: Node[]; text: Node[] } {
  const start = known.slice(0, 24)
  const at = nodes.slice(0, 4).findIndex((node) => lettersOf([node]).startsWith(start))
  const lead = nodes.slice(0, Math.max(0, at))
  const isLead = start.length === 24 && lead.every((node) => lettersOf([node]).length < 80)
  return isLead ? { lead, text: nodes.slice(lead.length) } : { lead: [], text: nodes }
}

const isList = (node?: Node) => typeof node === 'object' && /^[uo]l$/.test(node.tag)
/** Many blogs only write a subheading in bold, at times with a colon or an emoji beside it. */
const isHeading = (node: Node) =>
  typeof node === 'object' &&
  (/^h\d$/.test(node.tag) ||
    node.children.every(
      (child) => (typeof child === 'object' && child.tag === 'strong') || !lettersOf([child]),
    ))

/** Without the links that lead to another page. */
const unlinked = (node: Node): Node[] =>
  typeof node === 'string'
    ? [node]
    : node.tag === 'a' && node.href && !node.goal
      ? []
      : node.children.flatMap(unlinked)

/** Whether a short line is only a date, a link to a topic or an author, or a place such as "New York CNN —". */
function isAside(node: Node): boolean {
  const line = toText([node])
  if (/[-–—]$/.test(line) || !lettersOf(unlinked(node))) return true
  if (!hasNumber(line)) return false
  // No date is longer, and to sort thousands of accents on one letter takes minutes.
  const words = wordsOf(line.slice(0, 200))
  const isTime = timesIn(words)
  return words.length > 1 && words.every((word, at) => isTime[at] || /^\p{N}/u.test(word))
}

/** What of the lead belongs to the text: sentences, subheadings, key points and the line that names them. */
function withoutAsides(lead: Node[]): Node[] {
  const saysMore = (node: Node) => {
    const line = toText([node])
    const isQuoted = typeof node === 'object' && /^(pre|blockquote)$/.test(node.tag)
    // Only from the last of these signs, because to begin at each of a row of thousands takes minutes.
    const isSentence = /[\p{Sentence_Terminal}…][^\w\p{Sentence_Terminal}…]*$/u.test(line)
    return isQuoted || showsMore(node) || countWords(line) > 4 || isSentence
  }
  const stays = (node: Node, at: number): boolean =>
    saysMore(node) ||
    (!isAside(node) && (isHeading(node) || isList(node) || namesList(lead[at + 1], at + 1)))
  const namesList = (next: Node | undefined, at: number) =>
    next !== undefined && isList(next) && stays(next, at)
  return lead.filter(stays)
}

/**
 * Puts the whole article below what the feed sent, so that nothing someone has read moves or changes. Most teasers are
 * the first lines of the article: then the text goes on where the teaser stopped. Others are a summary of their own,
 * and the article begins below it.
 */
export function continueTeaser(
  teaser: Node[],
  all: Node[],
): {
  start: Node[]
  rest: Node[]
  goesOn: boolean
  /** The feed cut off the last paragraph of the start. */
  isCut: boolean
} {
  const opening = teaser.findIndex((node) => !isSilent(node) && lettersOf([node]))
  // Someone may hear a player above the first line already, so it stays there, and the one of the website is left out.
  const sounds = (opening < 0 ? teaser : teaser.slice(0, opening)).filter(hasPlayer)
  const whole = withoutPlayers(all, new Set(playersIn(sounds).map(fileOf)))
  if (opening < 0) return { start: sounds, rest: whole, goesOn: true, isCut: false }
  const known = lettersOf(teaser.filter((node) => !isSilent(node)))
  // Pictures above the first line would push it down. They follow after it.
  const first = whole.findIndex((node) => !isSilent(node))
  const above = first > 0 ? whole.slice(0, first) : []
  const { lead, text } = withoutLead(first > 0 ? whole.slice(first) : whole, known)
  // Below a picture, it can be the caption.
  const kept = above.length > 0 ? lead : withoutAsides(lead)

  let same = 0
  let count = 0
  let isCut = false
  for (const node of text) {
    const letters = isSilent(node) ? '' : lettersOf([node])
    const from = same
    for (const letter of letters) {
      if (known[same] !== letter) break
      same += letter.length
    }
    if (same === from && letters) break
    count++
    isCut = same - from < letters.length
    if (isCut) break
  }
  // Behind the last line, many feeds add a link such as "Read more".
  const isStart =
    same >= Math.min(12, known.length) && known.length - same <= Math.max(90, known.length * 0.35)
  if (!isStart) return { start: teaser, rest: whole, goesOn: false, isCut: false }
  return {
    start: [...sounds, ...text.slice(0, count)],
    // The player of a website is often made by a script and missing in `whole`. Then the one from the feed stays.
    rest: [...playersOnlyIn(teaser.slice(opening), whole), ...above, ...kept, ...text.slice(count)],
    goesOn: true,
    isCut,
  }
}

interface Shown {
  content: string
  teaser?: string
  full: boolean
  editedAt: number | null
  url: string | null
}

/** Whether the feed has edited what it sends, and the whole text was loaded before that. */
export const isFromBefore = ({
  full,
  teaser,
  editedAt,
}: Pick<Shown, 'teaser' | 'full' | 'editedAt'>) =>
  !full && teaser !== undefined && editedAt !== null

const spoken = (nodes: Node[]) => lettersOf(nodes.filter((node) => !isSilent(node)))

/** Whether an article begins like a teaser, but lacks some of its words. Then one of the two was corrected. */
export function lacksWords(whole: Node[], teaser: Node[]): boolean {
  const { start, goesOn } = continueTeaser(teaser, whole)
  return goesOn && !spoken(start).startsWith(spoken(teaser))
}

/**
 * The two parts of an article as the page shows them. Where a whole text from before an edit lacks the corrected words,
 * the teaser stays as it is, and all of the old text follows below it.
 */
export const partsOf = (
  article: Pick<Shown, 'teaser' | 'full' | 'editedAt'>,
  teaser: Node[],
  whole: Node[],
): ReturnType<typeof continueTeaser> => {
  if (!isFromBefore(article) || !lacksWords(whole, teaser)) return continueTeaser(teaser, whole)
  const rest = withoutPlayers(whole, new Set(playersIn(teaser).map(fileOf)))
  return { start: teaser, rest, goesOn: false, isCut: false }
}

/** All that the page shows of an article. A whole text from before an edit lacks what the feed has corrected since. */
export function shownText(article: Shown): string {
  const { content, teaser = '', url } = article
  if (!isFromBefore(article)) return content
  const { start, rest } = partsOf(article, parseContent(teaser, url), parseContent(content, url))
  // As on the page. An AI or a voice would else say both one after the other, as if both were true.
  const hint: Node = { tag: 'p', children: ['The whole article, from before the edit:'] }
  return toHtml([...start, { tag: 'hr', children: [] }, hint, ...rest])
}
