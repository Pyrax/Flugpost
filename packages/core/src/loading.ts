import { type Article, articleCommands } from './commands/articles.ts'
import { hasDense, pairsOf } from './content/dense.ts'
import { isCut, isMuchLess, isOtherText } from './content/edits.ts'
import { extractArticle } from './content/extract.ts'
import { parseContent } from './content/nodes.ts'
import { countWords, htmlToText, toText } from './content/text.ts'
import { wordsOf } from './content/times.ts'
import { teaserWords } from './content/whole.ts'
import { type Context, UserError } from './context.ts'
import { first, type Statement } from './db.ts'
import { checkIn, hasMark, isChallenge } from './feed/challenge.ts'
import { type HttpResponse, mayOpen } from './http.ts'
import { isHeldUp, signInFirst } from './online.ts'
import { indexAgainStatement } from './search.ts'
import { keepVersions, passOn, settleEdits } from './versions.ts'

const read = articleCommands['articles.get'].run

export interface Loaded extends Article {
  /** The website has edited the whole text that was here. */
  isEdited?: boolean
  /** The website shows much less of the article by now, so the text from before stays. */
  isLess?: boolean
}

/** No answer came from the website. It may be gone, or this device has no network. */
export class SilentError extends UserError {}

interface Wish {
  id: string
  /** Also when the whole text is here already. */
  again?: boolean
  /** Nobody has opened the article yet, so nobody would see that a wrong page came. */
  isAhead?: boolean
}

/** `isOne` when somebody wants this article, and not a folder all that were kept. */
export async function loadWhole(
  context: Context,
  { id, again = false, isAhead = false }: Wish,
  isOne: boolean,
): Promise<Loaded> {
  const article = await read(context, { id })
  if (!article.url) throw new UserError('This article has no web address.')
  if (article.full && !article.stale && !again) return article
  const feed = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE id = ?', [
    article.feedId,
  ])
  const page = await pageOf(context, article.url, feed?.url ?? '')
  const title = article.change?.originalTitle ?? article.title
  if (!names(page.text, title) && (await isHeldUp(context, article.url)))
    throw new SilentError(signInFirst)
  if (hidesBehindCheck(page, title))
    throw new UserError(`${new URL(article.url).host} ${onlyInBrowser}`)
  if (isAhead && !isAbout(page.text, [title, htmlToText(article.teaser ?? article.content)]))
    throw new UserError('The website has sent another page.')
  const full = extractArticle(page.text, page.url)
  const least = article.full ? 0 : Math.max(60, article.words)
  const old = article.teaser === undefined ? undefined : parseContent(article.content, article.url)
  const nodes = parseContent(full?.html ?? '', article.url)
  // Some websites ask for money after a few days, and then show less than before.
  const isLess =
    (article.full || old) && isMuchLess(full?.words ?? 0, countWords(htmlToText(article.content)))
  if (!full || full.words < least || isLess || (old && isCut(old, nodes)))
    return withoutMore(context, article)
  const isEdited = article.full && old !== undefined && isOtherText(old, nodes)
  await storeFull(context, article, full, isEdited, isOne)
  // While the website was asked, a translation may have come.
  return { ...(await read(context, { id })), isEdited }
}

/** Whether a page has the title of the article, or begins like it. */
function names(page: string, title: string): boolean {
  const letters = (text: string) => text.toLowerCase().replace(/&#?\w+;|[^\p{L}\p{N}]+/gu, '')
  return letters(page.slice(0, 300_000)).includes(letters(title).slice(0, 40))
}

/** Korean has spaces, but its words end differently in each sentence. */
const isDense = (word: string) => hasDense(word) || /\p{Script=Hangul}/u.test(word)
const partsOf = (text: string) =>
  wordsOf(text).flatMap((word) => (isDense(word) ? pairsOf(word) : word))

/**
 * Whether a page is about an article. While a website is being repaired, or wants an answer about cookies first, all of
 * its addresses lead to the same page. Feeds may shorten a title or change it a little.
 */
function isAbout(page: string, [title, teaser]: [title: string, teaser: string]): boolean {
  const all = partsOf(title)
  const long = all.filter((word) => word.length > 3 || isDense(word))
  const words = long.length > 0 ? long : all
  const says = (text: string) => {
    if (names(text, title) || (teaser && names(text, teaser))) return true
    const known = new Set(partsOf(text))
    return words.filter((word) => known.has(word)).length > words.length / 2
  }
  const start = page.slice(0, 300_000)
  // Some websites write "&uuml;" in place of the letter.
  return says(start) || says(htmlToText(start))
}

async function pageOf(context: Context, address: string, feedUrl: string) {
  if (!mayOpen(address, feedUrl))
    throw new UserError('This article links to an address on your own network.')
  const { host } = new URL(address)
  // Its links lead to a page that finds the article with a script, often behind a question about cookies.
  if (host === 'news.google.com')
    throw new UserError(
      'Google News only sends the headline. Open the article in the browser to read it.',
    )
  const response = await context.http(address).catch((error) => {
    if (error instanceof UserError) throw error
    throw new SilentError(`${host} could not be reached.`)
  })
  if (response.status === 404 || response.status === 410)
    throw new UserError('The website has taken this article down.')
  if (!response.ok) throw new UserError(`${host} ${refusalOf(response)}`)
  return response
}

/** Whether a check for robots came instead. But the article itself, or its website, may be called "Just a moment". */
function hidesBehindCheck(page: HttpResponse, title: string): boolean {
  const check = checkIn(page)
  const isCalledSo = check && (names(check.input, title) || names(title, check[0]))
  return hasMark(page) || Boolean(check && !isCalledSo)
}

const onlyInBrowser = 'shows this article only in a browser.'

/** Some refusals are over in a few minutes. Others are for every program, and trying again would not help. */
function refusalOf(response: HttpResponse): string {
  const { status } = response
  const isForPeople = isChallenge(response)
  if (!isForPeople && [408, 429, 503].includes(status))
    return 'is too busy to show the whole article at the moment.'
  // LinkedIn answers every program with 999.
  if (!isForPeople && status >= 500 && status < 600) return 'has a problem at the moment.'
  return onlyInBrowser
}

/** The website has nothing better than what is here. */
async function withoutMore(context: Context, { id, feedId, full, more }: Article): Promise<Loaded> {
  const { db, now } = context
  if (full) {
    await db.run('UPDATE articles SET full_outdated = 0, full_at = ? WHERE id = ?', [now(), id])
    return { ...(await read(context, { id })), isLess: true }
  }
  if (more !== 'no')
    await db.batch([
      { sql: 'UPDATE articles SET is_whole = 1 WHERE id = ?', params: [id] },
      { sql: 'UPDATE feeds SET without_more = without_more + 1 WHERE id = ?', params: [feedId] },
    ])
  return { ...(await read(context, { id })), more: 'no' }
}

/** Keeps the whole text from before when the website has edited it. */
async function storeFull(
  { db, now, changed }: Context,
  { id, feedId, editedAt }: Pick<Article, 'id' | 'feedId' | 'editedAt'>,
  { html, words, at }: { html: string; words: number; at?: number },
  isEdited: boolean,
  isOne: boolean,
): Promise<void> {
  // Another device may have loaded it long before this one hears of that.
  const noticedAt = now()
  const time = at ?? noticedAt
  await db.batch([
    ...(isEdited ? await keepVersions(db, [id]) : []),
    {
      sql: `UPDATE articles SET full_content = ?, full_outdated = 0, full_at = ?, words = ?,
        edited_at = CASE WHEN ? THEN ? ELSE edited_at END WHERE id = ?`,
      params: [html, time, words, Number(isEdited), noticedAt, id],
    },
    indexAgainStatement(id, htmlToText(html)),
    { sql: 'UPDATE feeds SET without_more = 0 WHERE id = ?', params: [feedId] },
    // Hundreds at once would all be in the small file, see exchange.ts. They have time until the next large one.
    ...(isOne ? [passOn(id, time)] : []),
  ])
  if (!isEdited && editedAt === null) return
  await settleEdits(db, [id])
  // The versions have more text now, so a window that shows them needs it too.
  changed('articles')
}

/**
 * Puts a whole text that another device has loaded later in the place of the one that is here. Returns false when the
 * website had much less of it by then, as in `loadWhole`.
 */
export async function replaceWhole(
  context: Context,
  id: string,
  html: string,
  at: number,
): Promise<boolean> {
  const article = await first<Old>(
    context.db,
    `SELECT id, feed_id AS feedId, url, edited_at AS editedAt, full_content AS whole, full_outdated = 1 AS isOutdated,
      iif(outdated_at > ?, content, NULL) AS edited FROM articles WHERE id = ? AND full_content IS NOT NULL`,
    [at, id],
  )
  if (!article) return false
  const { url, whole, isOutdated, edited } = article
  const [old, nodes] = [parseContent(whole, url), parseContent(html, url)]
  const words = countWords(toText(nodes))
  if ((!isOutdated && isMuchLess(words, countWords(toText(old)))) || isCut(old, nodes)) return false
  const isEdited = !isOutdated && isOtherText(old, nodes)
  // Another edit came since then, and what the feed has corrected still stands above the text.
  if (edited !== null) await context.db.batch(datedStatements(id, html, at, edited))
  else await storeFull(context, article, { html, words, at }, isEdited, false)
  return true
}

type Old = Pick<Article, 'id' | 'feedId' | 'url' | 'editedAt'> & {
  whole: string
  isOutdated: number
  edited: string | null
}

/**
 * A whole text that counts from this time on. When an edit came after that, `edited` is what the feed sends since then,
 * and still stands above the text. Then its words are those that count. When a later text or another edit has come
 * meanwhile, nothing changes, and the next look finds what is right by then.
 */
export const datedStatements = (
  id: string,
  html: string,
  at: number,
  edited: string | null = null,
): Statement[] => {
  const text = htmlToText(html)
  const isOld = Number(edited !== null)
  const words = countWords(edited === null ? text : htmlToText(edited))
  return [
    {
      sql: `UPDATE articles SET full_content = ?, full_at = ?, full_outdated = ?, words = ?
        WHERE id = ? AND (full_content IS NULL OR ifnull(full_at, 0) <= ?) AND (ifnull(outdated_at, 0) > ?) = ?`,
      params: [html, at, isOld, words, id, at, at, isOld],
    },
    indexAgainStatement(id, text, at),
  ]
}

/** Whether the website of an article may have more than the teaser that its feed sent. */
export const isTeaser = ({ more, words, url }: Article): boolean =>
  more !== 'no' && words < teaserWords && url !== null

/** The whole text where a feed sent only a teaser, for what would be of little use with the teaser alone. */
export async function wholeArticle(context: Context, id: string, isOne = true): Promise<Article> {
  const article = await read(context, { id })
  if (!isTeaser(article)) return article
  return loadWhole(context, { id }, isOne).catch(() => article)
}
