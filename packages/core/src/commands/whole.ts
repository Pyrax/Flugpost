import { z } from 'zod'
import { translationFor } from '../ai/translate.ts'
import { isCut, isOtherText } from '../content/edits.ts'
import { extractArticle } from '../content/extract.ts'
import { toHtml } from '../content/html.ts'
import { parseContent } from '../content/nodes.ts'
import { countWords, htmlToText, readingMinutes } from '../content/text.ts'
import { teaserWords } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { mayOpen, mayShow } from '../http.ts'
import {
  editedAt,
  keepVersions,
  readTextAt,
  settleEdits,
  type Version,
  versionsOf,
} from '../versions.ts'
import { type Article, articleCommands, assertKnown } from './articles.ts'

const read = articleCommands['articles.get'].run

interface Loaded extends Article {
  /** The website shows much less of the article by now, so the text from before stays. */
  isLess?: boolean
}

const loadFull = command({
  summary:
    'Load the full text of an article from its website, for feeds that only send a teaser. "again" also does that when it is here already, to see whether the website has edited it.',
  effect: 'write',
  input: z.object({ id: z.string(), again: z.boolean().default(false) }),
  async run(context, { id, again }): Promise<Loaded> {
    const article = await read(context, { id })
    if (!article.url) throw new UserError('This article has no web address.')
    if (article.full && !article.stale && !again) return article
    const feed = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE id = ?', [
      article.feedId,
    ])
    const page = await pageOf(context, article.url, feed?.url ?? '')
    const full = extractArticle(page.text, page.url)
    // Some websites ask for money after a few days, and then show less than before.
    const least =
      article.teaser === undefined
        ? Math.max(60, article.words)
        : countWords(htmlToText(article.content)) / 2
    const old = article.full ? parseContent(article.content, article.url) : undefined
    const nodes = parseContent(full?.html ?? '', article.url)
    if (!full || full.words < least || (old && isCut(old, nodes)))
      return withoutMore(context, article)
    const isEdited = old !== undefined && isOtherText(old, nodes)
    const editedAt = await storeFull(context, article, full, isEdited)
    const html = toHtml(
      parseContent(full.html, article.url, (url) => mayShow(url, feed?.url ?? '', context.host)),
    )
    return {
      ...article,
      content: html,
      teaser: article.teaser ?? article.content,
      words: full.words,
      minutes: readingMinutes(full.words),
      editedAt,
      full: true,
      stale: false,
      more: 'no',
      // More text tells its language better, and some feeds send none at all.
      translateInto: (await translationFor(context, id))?.language,
    }
  },
})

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
  if (!response.ok) throw new UserError(`${host} shows this article only in a browser.`)
  return response
}

/** The website has nothing better than what is here. */
async function withoutMore({ db, now }: Context, article: Article): Promise<Loaded> {
  const { id, feedId, full, more, words } = article
  if (full) {
    await db.run('UPDATE articles SET full_outdated = 0, full_at = ? WHERE id = ?', [now(), id])
    return { ...article, stale: false, isLess: true }
  }
  if (more !== 'no')
    await db.batch([
      { sql: 'UPDATE articles SET is_whole = 1 WHERE id = ?', params: [id] },
      { sql: 'UPDATE feeds SET without_more = without_more + 1 WHERE id = ?', params: [feedId] },
    ])
  return { ...article, minutes: readingMinutes(words), more: 'no' }
}

/** Keeps the whole text from before when the website has edited it. Returns when the article was last edited. */
async function storeFull(
  { db, userId, now, changed }: Context,
  { id, feedId, editedAt: lastEdit }: Article,
  { html, words }: { html: string; words: number },
  isEdited: boolean,
): Promise<number | null> {
  const time = now()
  await db.batch([
    ...(isEdited ? await keepVersions(db, [id]) : []),
    {
      sql: `UPDATE articles SET full_content = ?, full_outdated = 0, full_at = ?, words = ?,
        edited_at = CASE WHEN ? THEN ? ELSE edited_at END WHERE id = ?`,
      params: [html, time, words, Number(isEdited), time, id],
    },
    { sql: 'UPDATE feeds SET without_more = 0 WHERE id = ?', params: [feedId] },
  ])
  if (!isEdited && lastEdit === null) return null
  await settleEdits(db, [id])
  // The versions have more text now, so a window that shows them needs it too.
  changed('articles')
  const row = await first<{ editedAt: number | null }>(
    db,
    `SELECT ${editedAt('a', 'm')} AS editedAt FROM articles a LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id
      WHERE a.id = ?`,
    [userId, id],
  )
  return row?.editedAt ?? null
}

interface Versions {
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

/** The whole text where a feed sent only a teaser, for what would be of little use with the teaser alone. */
export async function wholeArticle(context: Context, id: string): Promise<Article> {
  const article = await read(context, { id })
  if (article.more === 'no' || article.words >= teaserWords || !article.url) return article
  return loadFull.run(context, { id, again: false }).catch(() => article)
}

export const wholeCommands = {
  'articles.loadFull': loadFull,
  'articles.versions': versions,
}
