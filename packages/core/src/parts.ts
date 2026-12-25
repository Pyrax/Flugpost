import type { Db } from './db.ts'
import { hashId } from './id.ts'
import { type Snapshot, sentDays, takeSnapshot } from './snapshot.ts'

/**
 * Devices tell each other everything once a day. In between, only what changed goes back and forth, because a snapshot
 * has one or two megabytes, and a phone would send it again after every article. The bookmarks are apart from that in
 * the files of a storage, see months.ts, and with a server, see texts.ts.
 * For that, each entry has a name, made from all that is in it. A changed entry has another name. So whoever knows the
 * names that the other side has seen can leave out those entries. What is left has the form of a snapshot and merges
 * like one. Where a name is missing for any reason, its entry is only sent once more.
 */
const lists = [
  'folders',
  'feeds',
  'settings',
  'rules',
  'marks',
  'originals',
  'bookmarks',
  'versions',
  'aiTexts',
  'summaries',
] as const

const day = 86_400_000

/** When a place was last told everything, and the names of what it has seen since. */
export interface Told {
  at: number
  names: string[]
  /** Of these, what is in the small file of this device. It stays there, even when another device has it as well. */
  own?: string[]
  /** The last one that a server named, see moments.ts. */
  moment?: string
  /** What the files of this device say about its AI, see thinkers.ts. */
  thinker?: string
}

/** Once a day, and when the clock was ahead that time. */
export const isLongAgo = ({ at }: Told, now: number): boolean => at > now || now - at >= day

/** The second day is for a clock that was wrong, and for what another device did while it was offline. */
export const lately = (now: number) => ({ since: now - 2 * day })

// Should two entries ever share such a short name, one of them arrives a day later.
export const nameOf = (entry: unknown) => hashId(JSON.stringify(entry)).slice(0, 8)

/** All entries with their names, list by list. */
function named(snapshot: Snapshot): [list: (typeof lists)[number], entries: [string, unknown][]][] {
  // A mark says little without the text that was read and what its note has replaced, and a version little without the
  // others of its article. So they share a name, and travel together.
  const texts = new Map(snapshot.readTexts)
  const notes = new Map(snapshot.notes)
  const versions = new Map(
    [...Map.groupBy(snapshot.versions ?? [], ({ id }) => id)].map(([id, all]) => [id, nameOf(all)]),
  )
  return lists.map((list) => {
    if (list === 'marks')
      return [
        list,
        snapshot.marks.map((mark) => {
          const note = notes.get(mark[0])
          return [nameOf([mark, texts.get(mark[0]), ...(note ? [note] : [])]), mark]
        }),
      ]
    // What an AI wrote about a bookmark has a name of its own among its texts, and is not always with the bookmark.
    if (list === 'bookmarks')
      return [list, snapshot.bookmarks.map((one) => [nameOf({ ...one, ai: undefined }), one])]
    if (list === 'versions')
      return [list, (snapshot.versions ?? []).map((one) => [versions.get(one.id) ?? '', one])]
    return [list, (snapshot[list] ?? []).map((entry) => [nameOf(entry), entry])]
  })
}

export const namesOf = (snapshot: Snapshot): string[] => [
  ...new Set(named(snapshot).flatMap(([, entries]) => entries.map(([name]) => name))),
]

/**
 * Leaves out what has these names. A bookmark keeps its feed, because a device without that has no place for it.
 * With `forOlder`, a feed also counts as known by the name that it has for a version without `removedAt`. Such a device
 * would else get it in each round. When only that is new, the exchange of everything brings it once a day.
 */
export function without(snapshot: Snapshot, names: Iterable<string>, forOlder = false): Snapshot {
  const seen = new Set(names)
  const older = new Set<unknown>(
    forOlder
      ? snapshot.feeds.filter(
          ({ removedAt, ...feed }) => removedAt !== undefined && seen.has(nameOf(feed)),
        )
      : [],
  )
  const rest: Snapshot = {
    ...snapshot,
    ...Object.fromEntries(
      named(snapshot).map(([list, entries]) => [
        list,
        entries.flatMap(([name, entry]) => (seen.has(name) || older.has(entry) ? [] : [entry])),
      ]),
    ),
    isPart: true,
  }
  const marks = new Set(rest.marks.map(([id]) => id))
  const feeds = new Set(rest.bookmarks.map(({ feedUrl }) => feedUrl))
  for (const { url } of rest.feeds) feeds.add(url)
  return {
    ...rest,
    feeds: snapshot.feeds.filter(({ url }) => feeds.has(url)),
    readTexts: snapshot.readTexts?.filter(([id]) => marks.has(id)),
    notes: snapshot.notes?.filter(([id]) => marks.has(id)),
  }
}

/**
 * Most of a whole snapshot is here already, and finding that out takes less than merging it. Bookmarks stay, because
 * the app may have been closed before one was in the search index.
 */
export async function withoutKnown(db: Db, userId: string, sent: Snapshot, now: number) {
  const span = { days: sentDays, bookmarks: 'none' } as const
  return without(sent, namesOf(await takeSnapshot(db, userId, now, span, (id) => id)))
}

export const isEmpty = (snapshot: Snapshot): boolean =>
  lists.every((list) => !snapshot[list]?.length)
