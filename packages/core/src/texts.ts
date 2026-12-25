import { countWords, htmlToText } from './content/text.ts'
import { isUncounted, teaserWords } from './content/whole.ts'
import type { Context } from './context.ts'
import { chunk } from './db.ts'
import { copyId, realId } from './id.ts'
import { isNoMail } from './mail/privacy.ts'
import { about } from './months.ts'
import { isAlone } from './readers.ts'
import { readBookmarks, type Snapshot } from './snapshot.ts'

/**
 * The texts of bookmarks are nearly all of what a person has, see months.ts. A device and its server first tell each
 * other of which articles they have them, and then only send those that the other one lacks.
 */
export type Kept = [id: string, worth: number]

/**
 * 2 is a whole text, 0 a teaser that a whole one would replace, and 1 is something between that stays. -1 is not in the
 * index yet, because the app was closed before it was there, so it has to come once more.
 */
export async function keptTexts(context: Context): Promise<Kept[]> {
  const { db, userId } = context
  const least = (await isAlone(db)) ? 0 : 1
  const rows = await db.all<{ id: string; worth: number; text: string | null }>(
    `SELECT a.id, CASE WHEN a.n NOT IN (SELECT rowid FROM articles_fts WHERE rowid = a.n) THEN -1
      WHEN a.words >= ${teaserWords} THEN 2 WHEN a.full_content IS NOT NULL THEN 1
      WHEN a.id LIKE '%~%' THEN 0 ELSE ${least} END AS worth,
      CASE WHEN ${isUncounted('a')} THEN a.full_content END AS text FROM marks m JOIN articles a ON a.id = m.article_id
      WHERE m.user_id = ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) AND ${isNoMail('m.article_id')}`,
    [userId],
  )
  const isWhole = (text: string | null) =>
    text !== null && countWords(htmlToText(text)) >= teaserWords
  return rows.map(({ id, worth, text }) => [realId(id), worth === 1 && isWhole(text) ? 2 : worth])
}

/** The articles that are `there` and that somebody with only those of `here` needs. */
export function missingIn(here: Kept[], there: Kept[]): string[] {
  const worthHere = new Map(here)
  return there.flatMap(([id, worth]) => {
    const own = worthHere.get(id)
    return own === undefined || own < 0 || (own === 0 && worth === 2) ? [id] : []
  })
}

const readTexts = ({ db, userId }: Context, ids: string[]) =>
  readBookmarks(db, userId, { only: ids.flatMap((id) => [id, copyId(id, userId)]) })

/** In characters. All texts of a person can be more than an app takes at once. */
const answerSize = 2_000_000

/** As many of them as one answer holds, and which are left. What came stays, also when the next answer gets lost. */
export async function firstTexts(context: Context, ids: string[]) {
  const bookmarks: Snapshot['bookmarks'] = []
  let size = 0
  let count = 0
  for (const part of chunk(ids, 50)) {
    if (size >= answerSize) break
    const texts = await readTexts(context, part)
    bookmarks.push(...texts)
    count += part.length
    size += texts.reduce((sum, { content }) => sum + content.length, 0)
  }
  return { bookmarks, more: ids.slice(count) }
}

/** These bookmarks, and all that `whole` says about their articles. */
export async function partWith(
  context: Context,
  whole: Snapshot,
  ids: string[],
): Promise<Snapshot> {
  const bookmarks = await readTexts(context, ids)
  const has = new Set(bookmarks.map(({ id }) => id))
  return {
    ...about(bookmarks, whole),
    versions: whole.versions?.filter(({ id }) => has.has(id)),
    aiTexts: whole.aiTexts.filter(({ id }) => has.has(id)),
  }
}
