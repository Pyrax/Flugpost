import { dense, hasDense } from './content/dense.ts'
import { chunk, type Db, runAll, type Statement } from './db.ts'
import { hashId } from './id.ts'
import type { Snapshot } from './snapshot.ts'

/**
 * Two devices can change the same note without knowing of each other, and nothing that someone wrote may get lost. So
 * each note remembers which texts it has replaced. What another device sends is then either one of those, or it has
 * replaced what is here, or both were written side by side. In that case the note keeps both, each as a part of its own.
 * Every device puts the same parts together in the same way, so all of them come to the same note, whoever was first.
 */
export interface Note {
  text: string
  at: number
  /** Nothing when only the time is known: from older versions of Flugpost, for which the latest note was the only one. */
  past: Past | null
}

/** Which texts a note has replaced, by their names. Everything before a certain time is known without a name. */
export type Past = NonNullable<Snapshot['notes']>[number][1]
type Part = [at: number, text: string]

/** The columns of `marks` in which a note is kept. */
export interface NoteRow {
  note: string | null
  /** Nothing where the article has no mark at all. */
  noteAt: number | null
  notePast: string | null
}
export const noteColumns = 'm.note, m.note_changed_at AS noteAt, m.note_past AS notePast'

export const noteOf = ({ note, noteAt, notePast }: NoteRow): Note => ({
  text: note ?? '',
  at: noteAt ?? 0,
  past: notePast ? JSON.parse(notePast) : null,
})

/** What goes into the three columns, in their order. */
export const noteValues = ({ text, at, past }: Note) => [
  text || null,
  at,
  past && JSON.stringify(past),
]

/** The names of a note that is written over and over would become longer than the note. */
const mostNames = 100

/** Begins with the time, so that names are in the order of their texts. */
const startOf = (time: number) => time.toString(36).padStart(9, '0')
const nameOf = ([at, text]: Part) => startOf(at) + hashId(text).slice(-5)

const partsOf = ({ text, at, past }: Note): Part[] => past?.parts ?? (at > 0 ? [[at, text]] : [])
/** Older versions send the note as they show it, with all of its parts in one text. */
const ownNames = (note: Note) =>
  note.at > 0 ? [...partsOf(note), [note.at, note.text] satisfies Part].map(nameOf) : []
const namesOf = (note: Note) => new Set([...(note.past?.seen ?? []), ...ownNames(note)])

/** Whether a text is still there in the other one: as some lines of it, or as its beginning. */
function isIn(text: string, other: string): boolean {
  const goesOn = other.startsWith(text) && !/^[\p{L}\p{N}]/u.test(other.slice(text.length))
  return !text || goesOn || `\n${other}\n`.includes(`\n${text}\n`)
}

/** Half of a block of code would turn everything after it into code. */
const isInCode = (lines: string[]) =>
  lines.filter((line) => /^\s*(```|~~~)/.test(line)).length % 2 === 1

/** With how many lines both begin. */
function sameStart(lines: string[], others: string[]): number {
  const end = lines.findIndex((line, at) => line !== others[at])
  let count = end < 0 ? lines.length : end
  while (isInCode(lines.slice(0, count))) count--
  return count
}

/** The earlier ones come first. Most often, all of them go on from the same text, and that stands there only once. */
function inOneText(parts: Part[]): string {
  const texts = parts.map(([, text]) => text.split('\n'))
  return texts
    .map((lines, at) => {
      const known = Math.max(0, ...texts.slice(0, at).map((others) => sameStart(lines, others)))
      return lines.slice(known).join('\n').replace(/^\n+/, '')
    })
    .filter(Boolean)
    .join('\n\n')
}

/** Leaves out what stands in another part already. An empty one is from a device that has removed the note. */
function withoutDoubles(parts: Part[]): Part[] {
  let rest = parts
  for (const part of parts)
    if (rest.some((other) => other !== part && isIn(part[1], other[1])))
      rest = rest.filter((other) => other !== part)
  return rest
}

function noteFrom(parts: Part[], at: number, until: number, names: Iterable<string>): Note {
  const text = inOneText(parts)
  const isOne = parts.length === 1 && parts[0]?.[0] === at
  const own = new Set([...parts, [at, text] satisfies Part].map(nameOf))
  const seen = [...new Set(names)]
    .filter((name) => !own.has(name) && name > startOf(until))
    .sort()
    .slice(-mostNames)
  const past = { until, seen, ...(!isOne && { parts }) }
  return { text, at, past: isOne && until === at && seen.length === 0 ? null : past }
}

const denseRun = new RegExp(`[${dense}]+`, 'g')
/** Languages without spaces have no words here, but each two letters that stand side by side. */
const wordsOf = (text: string) =>
  new Set(
    text
      .toLowerCase()
      // A name in other letters, such as "YouTube見る", is still one word.
      .replace(denseRun, ' $& ')
      .match(/[\p{L}\p{M}\p{N}]+|\p{Extended_Pictographic}/gu)
      ?.flatMap((word) =>
        hasDense(word) && word.length > 1
          ? Array.from({ length: word.length - 1 }, (_, at) => word.slice(at, at + 2))
          : word,
      ),
  )

/**
 * Until when a note knows of everything. An older version does not say what its text was written on. When the two have
 * few words in common, it was most likely written without having seen the other one.
 */
function untilOf(note: Note, other: Note): number {
  if (note.past) return note.past.until
  const [words, others] = [wordsOf(note.text), wordsOf(other.text)]
  const common = [...words].filter((word) => others.has(word)).length
  const isApart =
    other.past && note.text && other.text && 2 * common <= Math.min(words.size, others.size)
  return isApart ? 0 : note.at
}

/** What becomes of a note when another device sends its own. The order of the two makes no difference. */
export function joined(here: Note, sent: Note): Note {
  const [names, sentNames] = [namesOf(here), namesOf(sent)]
  // As an older version has got it from a newer one.
  if (!sent.past && ownNames(sent).every((name) => names.has(name))) return here
  if (!here.past && ownNames(here).every((name) => sentNames.has(name))) return sent
  const [until, sentUntil] = [untilOf(here, sent), untilOf(sent, here)]
  const isKept = (part: Part, by: Note, known: Set<string>, time: number) =>
    partsOf(by).some((own) => nameOf(own) === nameOf(part)) ||
    !(part[0] < time || known.has(nameOf(part)))
  const all = new Map([...partsOf(here), ...partsOf(sent)].map((part) => [nameOf(part), part]))
  const parts = withoutDoubles(
    [...all]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, part]) => part)
      .filter(
        (part) => isKept(part, here, names, until) && isKept(part, sent, sentNames, sentUntil),
      ),
  )
  const has = (note: Note) => String(partsOf(note).map(nameOf)) === String(parts.map(nameOf))
  const [early, late] = here.at < sent.at ? [here, sent] : [sent, here]
  // Older versions and other lists only take what has a later time.
  const isLate = has(late) && (has(early) || early.at < late.at)
  return noteFrom(parts, isLate ? late.at : late.at + 1, Math.max(until, sentUntil), [
    ...names,
    ...sentNames,
  ])
}

/** A person has seen the note and wrote this in its place. */
export function rewritten(note: Note, text: string, time: number): Note {
  const at = Math.max(time, note.at + 1)
  return noteFrom([[at, text]], at, note.past ? note.past.until : note.at, namesOf(note))
}

/** Nobody has written a note here yet. */
const none: Note = { text: '', at: 0, past: null }

/** The same note with a later time, for one that comes to an article long after it was written. */
const stamped = (note: Note, time: number): Note =>
  noteFrom(partsOf(note), Math.max(time, note.at), untilOf(note, none), namesOf(note))

/** Puts a note in the place of the one that was read, unless someone has changed that in the meantime. */
const writing = (
  userId: string,
  id: string,
  before: Note,
  after: Note,
  now: number,
): Statement => ({
  sql: `UPDATE marks SET note = x.text, note_changed_at = x.at, note_past = x.past,
    saved_at = iif(note IS x.text, saved_at, iif(coalesce(x.text, bookmarked_at) IS NULL, NULL, x.now)),
    muted = iif(coalesce(x.text, bookmarked_at) IS NULL, muted, 0)
    FROM (SELECT ? AS text, ? AS at, ? AS past, ? AS now) x
    WHERE user_id = ? AND article_id = ? AND note_changed_at = ?`,
  params: [...noteValues(after), now, userId, id, before.at],
})

/** The notes of these articles, also those that were removed. */
async function readNotes(db: Db, userId: string, ids: string[]): Promise<Map<string, Note>> {
  const rows = await db.all<NoteRow & { id: string }>(
    `SELECT m.article_id AS id, ${noteColumns} FROM marks m
      WHERE m.user_id = ? AND m.article_id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify(ids)],
  )
  return new Map(rows.map((row) => [row.id, noteOf(row)]))
}

/** Notes can be long, so only so many are in memory at once. */
const notesAtOnce = 200

const isSame = (one: Note, other: Note) => JSON.stringify(one) === JSON.stringify(other)

/**
 * Takes over the notes of a snapshot, as soon as its marks are here. `restores` also brings back one that was removed.
 */
export async function takeNotes(
  db: Db,
  userId: string,
  { marks, notes }: Pick<Snapshot, 'marks' | 'notes'>,
  restores: boolean,
  now: number,
): Promise<void> {
  const pasts = new Map(notes)
  const sent = marks.flatMap(([id, , savedAt, , , updatedAt, text, , time]): [string, Note][] => {
    // Backups from the first days have one time for all of it. A file that someone wrote may have none for the note.
    const known = time ?? (text === null ? 0 : updatedAt)
    const at = known || (text ? updatedAt || savedAt || 1 : 0)
    return at > 0 ? [[id, { text: text ?? '', at, past: pasts.get(id) ?? null }]] : []
  })
  // Again, until nothing is left of what someone wrote here in the same moment.
  for (let left of chunk(sent, notesAtOnce))
    while (left.length > 0) {
      const ids = left.map(([id]) => id)
      const here = await readNotes(db, userId, ids)
      const changed = left.flatMap(([id, note]) => {
        const before = here.get(id)
        if (!before) return []
        const both = joined(before, note)
        const isBack = restores && !both.text && note.text !== ''
        const after = isBack ? rewritten(both, note.text, note.at) : both
        return isSame(before, after) ? [] : [{ id, note, before, after }]
      })
      await runAll(
        db,
        changed.map(({ id, before, after }) => writing(userId, id, before, after, now)),
      )
      left = changed.map(({ id, note }) => [id, note])
    }
}

/**
 * The note of the first article of each pair goes over to the second one, whose mark has to be there by then. Whoever
 * wrote two finds both in it.
 */
export async function movingNotes(
  db: Db,
  userId: string,
  pairs: string[][],
  now: number,
): Promise<Statement[]> {
  const notes = await readNotes(db, userId, pairs.flat())
  return pairs.flatMap(([from = '', to = '']) => {
    const [old, here = none] = [notes.get(from), notes.get(to)]
    if (!old?.text) return []
    return [
      writing(userId, to, here, stamped(joined(here, old), now), now),
      writing(userId, from, old, rewritten(old, '', now), now),
    ]
  })
}
