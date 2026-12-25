import type { Context } from './context.ts'
import { hashId } from './id.ts'
import { readBookmarks, type Snapshot } from './snapshot.ts'

/**
 * The texts of bookmarks are nearly all of what a person has, and they hardly ever change. So they do not travel every
 * day with the rest: the bookmarks of each month in which the articles appeared have a file of their own. It is only
 * written again when one of them comes or goes. Its form is that of a snapshot, also for older versions of Flugpost.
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

type Kept = Pick<Snapshot, 'bookmarks' | 'feeds'>

/**
 * What the file of a month holds, without the texts and whatever may change for a feed. Only a feed that someone leaves
 * counts, or years later the file would bring it back.
 */
export const printOfMonth = ({ bookmarks, feeds }: Kept) =>
  hashId(
    JSON.stringify([
      bookmarks.map((one) => [
        one.id,
        one.feedUrl,
        one.guid,
        one.url,
        one.title,
        one.excerpt,
        one.author,
        one.imageUrl,
        one.words,
      ]),
      feeds.map(({ url, deleted }) => [url, deleted]),
    ]),
  )

/** A device that does not follow the feed of a bookmark has no other place for it. */
const withFeeds = (bookmarks: Snapshot['bookmarks'], { feeds }: Kept): Kept => {
  const urls = new Set(bookmarks.map(({ feedUrl }) => feedUrl))
  return { bookmarks, feeds: feeds.filter(({ url }) => urls.has(url)) }
}

/** `whole` has all bookmarks without their texts. A month in `old` that has none any more is still told, as empty. */
export function monthsOf({ db, userId }: Context, whole: Snapshot, old: string[]): Month[] {
  const months = Map.groupBy(whole.bookmarks, ({ publishedAt }) => nameOf(publishedAt))
  for (const name of old) if (!months.has(name)) months.set(name, [])
  return [...months].map(([name, brief]) => ({
    name,
    print: printOfMonth(withFeeds(brief, whole)),
    read: async () => {
      const between = [brief[0]?.publishedAt ?? 0, brief.at(-1)?.publishedAt ?? 0] as const
      const bookmarks = brief.length > 0 ? await readBookmarks(db, userId, { between }) : []
      return {
        format: whole.format,
        version: whole.version,
        savedAt: whole.savedAt,
        isPart: true,
        folders: [],
        settings: [],
        rules: [],
        marks: [],
        aiTexts: [],
        summaries: [],
        ...withFeeds(bookmarks, whole),
      }
    },
  }))
}
