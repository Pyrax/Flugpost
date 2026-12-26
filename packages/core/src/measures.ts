import type { Db } from './db.ts'

export interface Measure {
  /** In bytes */
  size: number
  /** Another text has another one. */
  tag: string
}

interface Known {
  /** Everything that the text of the file depended on. */
  print: string
  measure: Measure
  /** Whether the website most likely has more of the article. */
  isPart: boolean
}

/**
 * What the network drive knows about its files. Every look into a folder asks for the size of each, which only its whole
 * text can tell.
 */
interface Measures {
  known: Map<string, Known>
  /** Those of `known`, to find any of them. */
  keys: string[]
  /** How often the text of an article was corrected since the drive began to measure. */
  corrected: Map<string, number>
}

const all = new WeakMap<Db, Measures>()
/** About 20 MB. */
const most = 50_000

export function measuresOf(db: Db): Measures {
  const measures = all.get(db) ?? { known: new Map(), keys: [], corrected: new Map() }
  all.set(db, measures)
  return measures
}

export function remember({ known, keys }: Measures, key: string, value: Known): void {
  if (!known.has(key)) {
    // Any of them goes. Without the oldest, a program that copies everything again would never find what comes next.
    const place = keys.length < most ? keys.length : Math.floor(Math.random() * most)
    known.delete(keys[place] ?? '')
    keys[place] = key
  }
  known.set(key, value)
}

/** The database only says how long a text is, and another one can be just as long. */
export function noteCorrections(db: Db, ids: string[]): void {
  const measures = all.get(db)
  if (!measures) return
  const { corrected } = measures
  // Without these numbers, nothing that is known can be trusted.
  if (corrected.size > most) all.delete(db)
  for (const id of ids) corrected.set(id, (corrected.get(id) ?? 0) + 1)
}
