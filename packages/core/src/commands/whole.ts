import { z } from 'zod'
import { isCut, isOtherText } from '../content/edits.ts'
import { extractArticle } from '../content/extract.ts'
import { parseContent } from '../content/nodes.ts'
import { countWords, htmlToText } from '../content/text.ts'
import { teaserWords } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { checkIn, hasMark, isChallenge } from '../feed/challenge.ts'
import { type HttpResponse, mayOpen, mayShow } from '../http.ts'
import { isHeldUp, signInFirst } from '../online.ts'
import { indexAgainStatement } from '../search.ts'
import {
  editedAt,
  keepVersions,
  passOn,
  readTextAt,
  settleEdits,
  type Version,
  versionsOf,
} from '../versions.ts'
import { type Article, articleCommands } from './articles.ts'
import { assertKnown } from './marking.ts'

const read = articleCommands['articles.get'].run

export interface Loaded extends Article {
  /** The website has edited the whole text that was here. */
  isEdited?: boolean
  /** The website shows much less of the article by now, so the text from before stays. */
  isLess?: boolean
}

interface Wish {
  id: string
  again: boolean
}

/** `isOne` when somebody wants this article, and not a folder all that were kept. */
export async function loadWhole(
  context: Context,
  { id, again }: Wish,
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
    throw new UserError(signInFirst)
  if (hidesBehindCheck(page, title))
    throw new UserError(`${new URL(article.url).host} ${onlyInBrowser}`)
  const full = extractArticle(page.text, page.url)
  const least = article.full
    ? countWords(htmlToText(article.content)) / 2
    : Math.max(60, article.words)
  const old = article.teaser === undefined ? undefined : parseContent(article.content, article.url)
  const nodes = parseContent(full?.html ?? '', article.url)
  // Some websites ask for money after a few days, and then show less than before.
  if (!full || full.words < least || (old && isCut(old, nodes)))
    return withoutMore(context, article)
  const isEdited = article.full && old !== undefined && isOtherText(old, nodes)
  await storeFull(context, article, full, isEdited, isOne)
  // While the website was asked, a translation may have come.
  return { ...(await read(context, { id })), isEdited }
}

const loadFull = command({
  summary:
    'Load the full text of an article from its website, for feeds that only send a teaser. "again" also does that when it is here already, to see whether the website has edited it.',
  effect: 'write',
  input: z.object({ id: z.string(), again: z.boolean().default(false) }),
  run: (context, wish) => loadWhole(context, wish, true),
})

/** Whether a page has the title of the article, or begins like it. */
function names(page: string, title: string): boolean {
  const letters = (text: string) => text.toLowerCase().replace(/&#?\w+;|[^\p{L}\p{N}]+/gu, '')
  return letters(page.slice(0, 300_000)).includes(letters(title).slice(0, 40))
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
    throw new UserError(`${host} could not be reached.`)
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
  { id, feedId, editedAt }: Article,
  { html, words }: { html: string; words: number },
  isEdited: boolean,
  isOne: boolean,
): Promise<void> {
  const time = now()
  await db.batch([
    ...(isEdited ? await keepVersions(db, [id]) : []),
    {
      sql: `UPDATE articles SET full_content = ?, full_outdated = 0, full_at = ?, words = ?,
        edited_at = CASE WHEN ? THEN ? ELSE edited_at END WHERE id = ?`,
      params: [html, time, words, Number(isEdited), time, id],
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

export interface Versions {
  versions: Version[]
  /** Another device knows a newer text than the article has here. */
  isBehind: boolean
  /** Since when the text is known that this person had read before the newest one, or the newest one itself. */
  knownAt: number | null
}

const versions = command({
  summary:
    'All versions of an article that its website has edited, the newest first, with the time each one was first seen. Only those that were fetched here or on a synced device. "knownAt" is the time of the one that the person had read last before the newest one.',
  effect: 'read',
  input: z.object({ id: z.string() }),
  async run({ db, userId, host }, { id }): Promise<Versions> {
    await assertKnown({ db, userId }, id)
    const found = await first<{ url: string | null; feedUrl: string; knownAt: number | null }>(
      db,
      `SELECT a.url, f.url AS feedUrl, CASE WHEN m.opened_at IS NOT NULL THEN
          CASE WHEN ${editedAt('a', 'm')} > ${readTextAt('m')} THEN ${readTextAt('m')} ELSE coalesce(m.known_at, m.opened_at) END
        END AS knownAt FROM articles a JOIN feeds f ON f.id = a.feed_id
        LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.id = ?`,
      [userId, id],
    )
    const readHtml = (html: string) =>
      parseContent(html, found?.url, (url) => mayShow(url, found?.feedUrl ?? '', host))
    return {
      ...(await versionsOf(db, userId, id, readHtml)),
      knownAt: found?.knownAt ?? null,
    }
  },
})

/** Whether the website of an article may have more than the teaser that its feed sent. */
export const isTeaser = ({ more, words, url }: Article): boolean =>
  more !== 'no' && words < teaserWords && url !== null

/** The whole text where a feed sent only a teaser, for what would be of little use with the teaser alone. */
export async function wholeArticle(context: Context, id: string, isOne = true): Promise<Article> {
  const article = await read(context, { id })
  if (!isTeaser(article)) return article
  return loadWhole(context, { id, again: false }, isOne).catch(() => article)
}

export const wholeCommands = {
  'articles.loadFull': loadFull,
  'articles.versions': versions,
}
