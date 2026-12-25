import { teaserWords } from './content/whole.ts'
import type { Context } from './context.ts'
import { chunk } from './db.ts'
import { copyId, realId } from './id.ts'
import { isNoMail } from './mail/privacy.ts'
import { about } from './months.ts'
import { readBookmarks, type Snapshot } from './snapshot.ts'
import { isAlone } from './sync.ts'

/**
 * The texts of bookmarks are nearly all of what a person has, see months.ts. A device and its server first tell each
 * other of which articles they have them, and then only send those that the other one lacks.
 */
export type Kept = [id: string, worth: number]

/** 2 is a whole text, 0 a teaser that a whole one would replace, and 1 is something between that stays. */
export async function keptTexts(context: Context): Promise<Kept[]> {
  const { db, userId } = context
  const least = (await isAlone(context)) ? 0 : 1
  // What is not in the index yet comes once more, because the app was closed before it was there.
  const rows = await db.all<{ id: string; worth: number }>(
    `SELECT a.id, CASE WHEN a.words >= ${teaserWords} THEN 2 WHEN a.full_content IS NOT NULL OR a.id LIKE '%~%' THEN 1
      ELSE ${least} END AS worth FROM marks m JOIN articles a ON a.id = m.article_id
      WHERE m.user_id = ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) AND ${isNoMail('m.article_id')}
      AND a.n IN (SELECT rowid FROM articles_fts WHERE rowid = a.n)`,
    [userId],
  )
  return rows.map(({ id, worth }) => [realId(id), worth])
}

/** The articles that are `there` and that somebody with only those of `here` needs. */
export function missingIn(here: Kept[], there: Kept[]): string[] {
  const worthHere = new Map(here)
  return there.flatMap(([id, worth]) => {
    const own = worthHere.get(id)
    return own === undefined || (own === 0 && worth === 2) ? [id] : []
  })
}

export async function readTexts({ db, userId }: Context, ids: string[]) {
  const bookmarks: Snapshot['bookmarks'] = []
  for (const part of chunk(ids, 1000)) {
    const only = part.flatMap((id) => [id, copyId(id, userId)])
    bookmarks.push(...(await readBookmarks(db, userId, { only })))
  }
  return bookmarks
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
