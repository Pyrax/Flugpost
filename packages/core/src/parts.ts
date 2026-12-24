import { hashId } from './id.ts'
import type { Snapshot } from './snapshot.ts'

/**
 * Devices tell each other everything once a day. In between, only what changed goes back and forth, because a snapshot
 * has one or two megabytes, and a phone would send it again after every article.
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
  'bookmarks',
  'aiTexts',
  'summaries',
] as const

const day = 86_400_000

/** When a place was last told everything, and the names of what it has seen since. */
export interface Told {
  at: number
  names: string[]
}

/** Once a day, and when the clock was ahead that time. */
export const isLongAgo = ({ at }: Told, now: number): boolean => at > now || now - at >= day

/** Between two devices that talk through a server. The second day is for what another one did while it was offline. */
export const lately = (now: number) => ({ since: now - 2 * day })

// Should two entries ever share such a short name, one of them arrives a day later.
const nameOf = (entry: unknown) => hashId(JSON.stringify(entry)).slice(0, 8)

export const namesOf = (snapshot: Snapshot): string[] =>
  lists.flatMap((list) => snapshot[list].map(nameOf))

export function without(snapshot: Snapshot, names: Iterable<string>): Snapshot {
  const seen = new Set(names)
  const rest = lists.map((list) => [
    list,
    (snapshot[list] as unknown[]).filter((entry) => !seen.has(nameOf(entry))),
  ])
  return { ...snapshot, ...Object.fromEntries(rest), isPart: true }
}

export const isEmpty = (snapshot: Snapshot): boolean =>
  lists.every((list) => snapshot[list].length === 0)
