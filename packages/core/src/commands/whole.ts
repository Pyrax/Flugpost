import { z } from 'zod'
import { parseContent } from '../content/nodes.ts'
import { isFromBefore, teaserWords } from '../content/whole.ts'
import { type Context, command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { mayShow, ShutOutError } from '../http.ts'
import { type Loaded, loadWhole } from '../loading.ts'
import { mayLoadAhead } from '../newsfiles/ahead.ts'
import { lookForRest } from '../newsfiles/index.ts'
import { day } from '../newsfiles/names.ts'
import { readSettings } from '../settings.ts'
import { editedAt, readTextAt, type Version, versionsOf } from '../versions.ts'
import { type Article, articleCommands } from './articles.ts'
import { assertKnown } from './marking.ts'

const loadFull = command({
  summary:
    'Load the full text of an article from its website, for feeds that only send a teaser. "again" also does that when it is here already, to see whether the website has edited it.',
  effect: 'write',
  input: z.object({ id: z.string(), again: z.boolean().default(false) }),
  async run(context, wish): Promise<Loaded> {
    try {
      return await loadWhole(context, wish, true)
    } catch (error) {
      if (!(error instanceof UserError) || wish.again) throw error
      // Another device can load it, and may have done so already.
      if (!(await lookForRest(context, wish.id).catch(() => false))) throw error
      const article = await articleCommands['articles.get'].run(context, wish)
      if (article.more === 'no' && !article.stale) return article
      if (!(error instanceof ShutOutError) || !(await isLoadedAhead(context, article))) throw error
      throw new UserError(
        `${error.host} does not let a page in a browser read it. Flugpost on your phone or computer tries to load the rest the next time it runs, a phone only on Wi-Fi, and sends it here.`,
      )
    }
  },
})

/** Whether other devices load the rest of an article for this one, as in newsfiles/ahead.ts. */
async function isLoadedAhead({ db, userId, now }: Context, article: Article): Promise<boolean> {
  if (!article.url || !mayLoadAhead(article.url)) return false
  const found = await first<{ choice: number | null; editedAt: number | null }>(
    db,
    `SELECT s.options ->> 'fullText' AS choice, a.outdated_at AS editedAt FROM articles a
      JOIN subscriptions s ON s.feed_id = a.feed_id WHERE a.id = ? AND s.user_id = ?`,
    [article.id, userId],
  )
  // Since an edit, the website may show less than what is here, and then the others keep the text from before as well.
  if (isFromBefore(article) && (found?.editedAt ?? Infinity) < now() - day) return false
  if (typeof found?.choice === 'number') return found.choice === 1
  const isShort = article.words < teaserWords || article.teaser !== undefined
  return isShort && (await readSettings(db, userId)).wholeArticles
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

export const wholeCommands = {
  'articles.loadFull': loadFull,
  'articles.versions': versions,
}
