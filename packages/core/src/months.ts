import type { Context } from './context.ts'
import { hashId } from './id.ts'
import { readBookmarks, readSummaries, type Snapshot, summariesSince } from './snapshot.ts'

/**
 * The texts of bookmarks are nearly all of what a person has, and they hardly ever change. So they do not travel every
 * day with the rest: the bookmarks of each month in which the articles appeared have a file of their own. It is only
 * written again when one of them comes or goes, when a device loads its whole text, or when an AI writes about it. Its
 * form is that of a snapshot, also for older versions of Flugpost. The summaries of a month are in there too, as soon as
 * the large file no longer has them.
 */
export interface Month {
  /** What the name of its file ends with. */
  name: string
  print: string
  read: () => Promise<Snapshot>
}

/** Some feeds have strange dates. They all go to the first or the last month that has a name of six digits. */
const nameOf = (time: number) => {
  const date = new Date(Math.max(0, Math.min(time, Date.UTC(9999, 11))))
  return `b${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

type Kept = Pick<Snapshot, 'bookmarks' | 'feeds' | 'marks' | 'summaries'>

/**
 * What the file of a month holds, without the texts and whatever may change for a feed. Of a text by an AI, it is when
 * that was written. Only a feed that someone leaves counts, or years later the file would bring it back. Of a mark, it is
 * when the article was kept: whoever does that a second time may have devices that have deleted its text in between, and
 * they only read a file that is new. It is also when the note was written, or the text of one that is deleted would stay.
 */
export const printOfMonth = ({ bookmarks, feeds, marks, summaries }: Kept) => {
  const times = new Map(
    marks.map(([id, , , , , , , changedAt, notedAt]) => [id, [changedAt, notedAt]]),
  )
  return hashId(
    JSON.stringify([
      bookmarks.map((one) => [
        one.id,
        times.get(one.id),
        one.feedUrl,
        one.guid,
        one.url,
        one.title,
        one.excerpt,
        one.author,
        one.imageUrl,
        one.words,
        ...(one.discussion ? [one.discussion] : []),
        ...(one.ai ? [one.ai.createdAt] : []),
      ]),
      feeds.map(({ url, deleted }) => [url, deleted]),
      ...summaries.map(({ id, createdAt }) => [id, createdAt]),
    ]),
  )
}

/** With their marks, and with their feeds, because a device that does not follow one has no other place for them. */
const complete = (
  bookmarks: Snapshot['bookmarks'],
  { feeds, marks, readTexts, notes }: Snapshot,
) => {
  const ids = new Set(bookmarks.map(({ id }) => id))
  const urls = new Set(bookmarks.map(({ feedUrl }) => feedUrl))
  return {
    bookmarks,
    feeds: feeds.filter(({ url }) => urls.has(url)),
    marks: marks.filter(([id]) => ids.has(id)),
    readTexts: readTexts?.filter(([id]) => ids.has(id)),
    notes: notes?.filter(([id]) => ids.has(id)),
  }
}

/** A snapshot of nothing but these bookmarks. */
export const about = (bookmarks: Snapshot['bookmarks'], whole: Snapshot): Snapshot => ({
  format: whole.format,
  version: whole.version,
  savedAt: whole.savedAt,
  isPart: true,
  folders: [],
  settings: [],
  rules: [],
  originals: [],
  aiTexts: [],
  summaries: [],
  ...complete(bookmarks, whole),
})

/** `whole` has all bookmarks without their texts. A month in `old` that has none any more is still told, as empty. */
export async function monthsOf(
  { db, userId }: Context,
  whole: Snapshot,
  old: string[],
): Promise<Month[]> {
  const past = await readSummaries(db, userId, 'created_at <= ? AND deleted = 0', [
    summariesSince(whole.savedAt),
  ])
  const summaries = Map.groupBy(past, ({ createdAt }) => nameOf(createdAt))
  const months = Map.groupBy(whole.bookmarks, ({ publishedAt }) => nameOf(publishedAt))
  return [...new Set([...months.keys(), ...summaries.keys(), ...old])].map((name) => {
    const brief = months.get(name) ?? []
    const written = summaries.get(name) ?? []
    return {
      name,
      print: printOfMonth({ ...complete(brief, whole), summaries: written }),
      read: async () => {
        const between = [brief[0]?.publishedAt ?? 0, brief.at(-1)?.publishedAt ?? 0] as const
        const bookmarks = brief.length > 0 ? await readBookmarks(db, userId, { between }) : []
        return { ...about(bookmarks, whole), summaries: written }
      },
    }
  })
}
