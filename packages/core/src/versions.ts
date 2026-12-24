import { breathe } from './breathe.ts'
import { gistOf, gistOfTitle } from './content/edits.ts'
import { toHtml } from './content/html.ts'
import { type Node, parseContent } from './content/nodes.ts'
import type { Db, Statement } from './db.ts'
import { hashId, personOf } from './id.ts'

const day = 86_400_000

/** A text that an article had for a while. */
export interface Version {
  /** Since when it is known. */
  at: number
  title: string
  /** What the feed sent. */
  content: string
  /** The whole article, where it had been loaded from the website. */
  whole: string | null
}

/** The same as devices send it to each other. */
export interface SentVersion extends Version {
  id: string
  /** When it came back after another text had taken its place. */
  backAt: number | null
}

/** A text of an article, on this device or on another one of this person. */
interface Known {
  id: string
  print: string
  at: number
  backAt: number | null
  /** The article has it right now, on this device. */
  isHere: boolean
  /** It was here before the text that is here now. */
  isOwn: boolean
  /** Null when the same text is here from the feed or website. */
  title: string | null
  content: string | null
  whole: string | null
}

const prints = new Map<string, string>()

/**
 * Tells a text apart from others, in three parts: the title, what the feed sent, and the whole article. Texts that
 * differ only in what is no edit have the same one, whoever fetched them.
 */
function printOf({ title, content, whole }: Pick<Version, 'title' | 'content' | 'whole'>): string {
  const key = hashId([title, content, whole ?? ''].join('\n'))
  const known = prints.get(key)
  if (known !== undefined) return known
  const print = [
    hashId(gistOfTitle(title)),
    hashId(gistOf(parseContent(content))),
    whole === null ? '' : hashId(gistOf(parseContent(whole))),
  ].join(' ')
  if (prints.size > 1000) prints.clear()
  prints.set(key, print)
  return print
}

/** A device that has not loaded the whole article still has the same text as one that has. */
function isSame(a: string, b: string): boolean {
  const [title, text, whole] = a.split(' ')
  const [otherTitle, otherText, otherWhole] = b.split(' ')
  if (title !== otherTitle) return false
  if (text === otherText) return !whole || !otherWhole || whole === otherWhole
  // A bookmark from another device has the whole article in place of what the feed sent.
  return (!whole && text === otherWhole) || (!otherWhole && otherText === whole)
}

/** The text that counts now, for the article alias `a`. A whole text from before the last edit belongs to the older version. */
const present =
  'a.id, a.title, a.content, CASE WHEN a.full_outdated = 1 THEN NULL ELSE a.full_content END AS whole'

/** All that this person's devices know of these articles. `isBrief` leaves out the texts themselves. */
async function knownOf(db: Db, userId: string, ids: string[], isBrief = false): Promise<Known[]> {
  const list = JSON.stringify(ids)
  const [older, now] = await Promise.all([
    db.all<Omit<Known, 'isHere' | 'isOwn'> & { userId: string }>(
      `SELECT article_id AS id, user_id AS userId, print, at, back_at AS backAt, title,
        ${isBrief ? 'NULL AS content, NULL AS whole' : 'content, full_content AS whole'}
        FROM versions WHERE article_id IN (SELECT value FROM json_each(?)) AND user_id IN ('', ?)`,
      [list, userId],
    ),
    db.all<Version & { id: string; editedAt: number | null; fullAt: number | null }>(
      `SELECT ${present}, a.fetched_at AS at, a.edited_at AS editedAt, a.full_at AS fullAt FROM articles a
        WHERE a.id IN (SELECT value FROM json_each(?))`,
      [list],
    ),
  ])
  const known = older.map(
    ({ userId, ...version }): Known => ({ ...version, isHere: false, isOwn: !userId }),
  )
  for (const { editedAt, fullAt, at, ...text } of now) {
    await breathe()
    const print = printOf(text)
    const wasHere = known.some((one) => one.id === text.id && one.isOwn && isSame(one.print, print))
    known.push({
      ...text,
      print,
      at: editedAt ?? (text.whole === null ? at : Math.max(at, fullAt ?? 0)),
      backAt: wasHere ? editedAt : null,
      isHere: true,
      isOwn: false,
    })
  }
  return known
}

/** Besides the first one, only so many of the newest ones stay. A live blog changes a hundred times a day. */
const newest = 11

/**
 * What an article said one after the other, the oldest first. What several devices fetched is one text, and counts from
 * when the first of them had it.
 */
function historyOf(known: Known[]): { at: number; texts: Known[] }[] {
  const texts: Known[][] = []
  // Those with the whole article come first. One without it may be the same as several, and then it is the oldest.
  const isBeginning = ({ print }: Known) => Number(print.endsWith(' '))
  for (const one of known.toSorted((a, b) => isBeginning(a) - isBeginning(b) || a.at - b.at)) {
    const same = texts.find(([first]) => first && isSame(first.print, one.print))
    if (same) same.push(one)
    else texts.push([one])
  }
  const history = texts
    .filter((same) => same.some(({ title }) => title !== null))
    .flatMap((texts) => {
      const at = Math.min(...texts.map((text) => text.at))
      const backAt = Math.max(...texts.map(({ backAt }) => backAt ?? 0))
      return [{ at, texts }, ...(backAt > at ? [{ at: backAt, texts }] : [])]
    })
    .sort((a, b) => a.at - b.at || ((a.texts[0]?.print ?? '') < (b.texts[0]?.print ?? '') ? -1 : 1))
    .filter(({ texts }, index, all) => texts !== all[index - 1]?.texts)
  return history.length > newest + 2
    ? [...history.slice(0, 1), ...history.slice(-newest - 1)]
    : history
}

/** Of the same texts, the one that says the most. */
const bestOf = (texts: Known[]): Known | undefined =>
  texts
    .filter(({ title }) => title !== null)
    .toSorted(
      (a, b) =>
        Number(b.whole !== null) - Number(a.whole !== null) || Number(b.isHere) - Number(a.isHere),
    )[0]

/** Keeps the texts of these articles, which are about to be replaced. */
export async function keepVersions(db: Db, ids: string[]): Promise<Statement[]> {
  if (ids.length === 0) return []
  const rows = await db.all<Version & { id: string }>(
    `SELECT ${present}, coalesce(a.edited_at, a.fetched_at) AS at FROM articles a
      WHERE a.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  )
  return rows.flatMap(({ id, at, title, content, whole }) => {
    const print = printOf({ title, content, whole })
    // On a server, the copy of a bookmark belongs to one person.
    const owner = personOf(id)
    const last = 'max(at, ifnull(back_at, 0))'
    return [
      {
        sql: `INSERT INTO versions (article_id, user_id, print, at, title, content, full_content) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (article_id, user_id, print) DO UPDATE SET back_at = excluded.at WHERE excluded.at > versions.at`,
        params: [id, owner, print, at, title, content, whole],
      },
      {
        sql: `DELETE FROM versions WHERE article_id = ? AND user_id = ?
          AND at > (SELECT min(at) FROM versions WHERE article_id = ? AND user_id = ?)
          AND ${last} <= (SELECT ${last} FROM versions WHERE article_id = ? AND user_id = ? ORDER BY 1 DESC LIMIT 1 OFFSET ${newest})`,
        params: [id, owner, id, owner, id, owner],
      },
      // Another device may have sent the same text before.
      {
        sql: `UPDATE versions SET title = NULL, content = NULL, full_content = NULL
          WHERE article_id = ? AND user_id <> ? AND print = ?`,
        params: [id, owner, print],
      },
    ]
  })
}

/** SQL for when an article was edited, for its alias `a` and that of its marks. */
export const editedAt = (a: string, m: string) => `coalesce(${m}.edited_at, ${a}.edited_at)`

/** SQL for since when the text is known that this person has read last. Without that, the time of the reading. */
export const readTextAt = (m: string) => `coalesce(${m}.text_at, ${m}.updated_at)`

/** SQL that remembers which text someone knew when they read a newer one. */
export const rememberKnown = `known_at = CASE WHEN marks.opened_at IS NOT NULL AND ${readTextAt('marks')} <
  coalesce(marks.edited_at, (SELECT a.edited_at FROM articles a WHERE a.id = marks.article_id))
  THEN ${readTextAt('marks')} ELSE marks.known_at END`

const editStatement = (userId: string, id: string, known: Known[]): Statement => {
  const history = historyOf(known)
  return {
    sql: 'UPDATE marks SET edited_at = ? WHERE user_id = ? AND article_id = ?',
    params: [history.length > 1 ? (history.at(-1)?.at ?? null) : null, userId, id],
  }
}

/** After an edit was stored: another device may have noticed it earlier, or knows one that this device has missed. */
export async function settleEdits(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const people = await db.all<{ userId: string; id: string }>(
    `SELECT DISTINCT user_id AS userId, article_id AS id FROM versions
      WHERE user_id <> '' AND article_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  )
  for (const [userId, articles] of Map.groupBy(people, (row) => row.userId)) {
    const ids = articles.map(({ id }) => id)
    const known = Map.groupBy(await knownOf(db, userId, ids, true), ({ id }) => id)
    await db.batch([...known].map(([id, texts]) => editStatement(userId, id, texts)))
  }
}

/** All texts of an article, the newest first. `read` leaves out what must not be shown. */
export async function versionsOf(
  db: Db,
  userId: string,
  id: string,
  read: (html: string) => Node[],
): Promise<{ versions: Version[]; isBehind: boolean }> {
  const history = historyOf(await knownOf(db, userId, [id]))
  const clean = (html: string | null | undefined) => toHtml(read(html ?? ''))
  return {
    versions: history
      .map(({ at, texts }) => {
        const best = bestOf(texts)
        const whole = best?.whole ?? null
        return {
          at,
          title: best?.title ?? '',
          content: clean(best?.content),
          whole: whole === null ? null : clean(whole),
        }
      })
      .reverse(),
    isBehind: !history.at(-1)?.texts.some(({ isHere }) => isHere),
  }
}

/** For so long, devices tell each other about an edit. What someone keeps has no end. */
const sentDays = 30
/** In characters. Every device sends all of it whenever something changes. One article gets a quarter of it at most. */
const room = 1_000_000

const sizeOf = ({ title, content, whole }: Version) =>
  title.length + content.length + (whole?.length ?? 0)

/** The newest text of an article, the first one, and as many others as there is space for. */
function fitting(texts: SentVersion[], space: number): SentVersion[] {
  const [first, ...rest] = texts
  const newer = rest.reverse()
  const taken: SentVersion[] = []
  for (const text of [newer[0], first, ...newer.slice(1)]) {
    if (!text || sizeOf(text) > space) break
    space -= sizeOf(text)
    taken.push(text)
  }
  return taken.length > 1 ? taken : []
}

/**
 * The versions of articles that this person has opened or kept. Whatever else a feed edits is of no use on another
 * device, and would make every device send its file again all day long.
 */
export async function sentVersions(db: Db, userId: string, today: number): Promise<SentVersion[]> {
  const since = today - sentDays * day
  const wanted = await db.all<{ id: string }>(
    `SELECT m.article_id AS id FROM marks m WHERE m.user_id = ? AND m.saved_at IS NOT NULL
        AND EXISTS (SELECT 1 FROM versions v WHERE v.article_id = m.article_id AND v.user_id IN ('', ?))
      UNION SELECT m.article_id FROM (SELECT id FROM articles WHERE edited_at > ?
          UNION SELECT article_id FROM versions WHERE user_id = ? AND max(at, ifnull(back_at, 0)) > ?) e
        JOIN marks m ON m.user_id = ? AND m.article_id = e.id WHERE m.opened_at IS NOT NULL`,
    [userId, userId, since, userId, since, userId],
  )
  if (wanted.length === 0) return []
  const known = await knownOf(
    db,
    userId,
    wanted.map(({ id }) => id),
  )
  const articles = [...Map.groupBy(known, ({ id }) => id)].map(([id, texts]) => {
    const history = historyOf(texts)
    const list = [...Map.groupBy(history, ({ texts }) => texts)].flatMap(([same, times]) => {
      const { title, content, whole } = bestOf(same) ?? {}
      const [at = 0, backAt = null] = times.map(({ at }) => at)
      return typeof title === 'string' && typeof content === 'string'
        ? [{ id, at, backAt, title, content, whole: whole ?? null }]
        : []
    })
    return { id, at: history.at(-1)?.at ?? 0, list }
  })
  let left = room
  return (
    articles
      .filter(({ list }) => list.length > 1)
      // The order must not change by chance, or the file would count as new.
      .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
      .flatMap(({ list }) => {
        const texts = fitting(list, Math.min(left, room / 4))
        left -= texts.reduce((sum, text) => sum + sizeOf(text), 0)
        return texts
      })
  )
}

/** Changes with what `sentVersions` returns. */
export const printOfAll = (versions: SentVersion[]) =>
  hashId(
    JSON.stringify(
      versions.map(({ id, at, backAt, title, content, whole }) => [
        id,
        at,
        backAt,
        title,
        content,
        whole,
      ]),
    ),
  )

/** What another device of this person had and this one did not. */
export async function versionStatements(
  db: Db,
  userId: string,
  versions: SentVersion[],
  now: number,
): Promise<Statement[]> {
  if (versions.length === 0) return []
  const sent = Map.groupBy(versions, ({ id }) => id)
  const here = Map.groupBy(await knownOf(db, userId, [...sent.keys()], true), ({ id }) => id)
  const statements: Statement[] = []
  for (const [id, list] of sent) {
    const known = here.get(id) ?? []
    const news: Known[] = []
    for (const version of list) {
      await breathe()
      const print = printOf(version)
      const same = known.filter((one) => one.print === print)
      // A clock that was wrong for a moment must not make it the newest one for years.
      const at = Math.min(version.at, now)
      const backAt = version.backAt && Math.min(version.backAt, now)
      const isEarlier = at < Math.min(...same.map((one) => one.at))
      if (!isEarlier && (backAt ?? 0) <= Math.max(...same.map((one) => one.backAt ?? 0))) continue
      // Then only the time is new.
      const isOwn = same.some((one) => one.isOwn)
      const { title, content, whole } = isOwn
        ? { title: null, content: null, whole: null }
        : version
      news.push({ id, print, at, backAt, title, content, whole, isHere: false, isOwn: false })
    }
    if (news.length === 0) continue
    const all = [...known, ...news]
    const kept = new Set(historyOf(all).flatMap(({ texts }) => texts.map(({ print }) => print)))
    statements.push(
      ...news.filter(({ print }) => kept.has(print)).map((version) => insertion(userId, version)),
      {
        sql: `DELETE FROM versions WHERE article_id = ? AND user_id = ? AND print NOT IN (SELECT value FROM json_each(?))`,
        params: [id, userId, JSON.stringify([...kept])],
      },
      editStatement(userId, id, all),
    )
  }
  return statements
}

const insertion = (userId: string, version: Known): Statement => ({
  sql: `INSERT INTO versions (article_id, user_id, print, at, back_at, title, content, full_content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (article_id, user_id, print) DO UPDATE SET at = min(versions.at, excluded.at),
    back_at = nullif(max(ifnull(versions.back_at, 0), ifnull(excluded.back_at, 0)), 0),
    title = coalesce(versions.title, excluded.title), content = coalesce(versions.content, excluded.content),
    full_content = CASE WHEN versions.title IS NULL THEN excluded.full_content ELSE versions.full_content END`,
  params: [
    version.id,
    userId,
    version.print,
    version.at,
    version.backAt,
    version.title,
    version.content,
    version.whole,
  ],
})
