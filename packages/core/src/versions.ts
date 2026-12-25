import { breathe } from './breathe.ts'
import { gistOf, gistOfTitle } from './content/edits.ts'
import { toHtml } from './content/html.ts'
import { type Node, parseContent } from './content/nodes.ts'
import { type Db, runAll, type Statement } from './db.ts'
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
  /** It was on this device before the text that is here now. */
  isOwn: boolean
  /** Another device has just sent it. */
  isSent?: boolean
  /** Null when the same text is here from the feed or website. */
  title: string | null
  content: string | null
  whole: string | null
}

type Text = Known & {
  /** The title and what the feed sent, or nothing when a bookmark brought only the whole article. */
  feed: string
  /** The whole article, or nothing when it was not loaded. */
  page: string
  /**
   * What the feed sent is unknown, or from before an edit while the whole article is from after it. A device has that
   * when it loads an article before it visits the feed again.
   */
  isMixed: boolean
}

/** Every print begins with it. Whoever changes what counts as an edit, in edits.ts, changes it too. */
const rule = '3.'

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
    `${rule}${hashId(gistOfTitle(title))}`,
    hashId(gistOf(parseContent(content))),
    whole === null ? '' : hashId(gistOf(parseContent(whole))),
  ].join(' ')
  if (prints.size > 1000) prints.clear()
  prints.set(key, print)
  return print
}

/** Texts that an older version of the app has stored get the print of this one. Else the same text would be here twice. */
async function renewPrints(db: Db, ids: string[]): Promise<void> {
  const old = await db.all<Version & { id: string; print: string }>(
    `SELECT article_id AS id, print, title, content, full_content AS whole FROM versions
      WHERE article_id IN (SELECT value FROM json_each(?)) AND print NOT LIKE '${rule}%' AND title IS NOT NULL ORDER BY at`,
    [JSON.stringify(ids)],
  )
  const statements: Statement[] = []
  for (const { id, print, ...version } of old) {
    await breathe()
    statements.push(
      {
        sql: 'UPDATE OR IGNORE versions SET print = ? WHERE article_id = ? AND print = ?',
        params: [printOf(version), id, print],
      },
      { sql: 'DELETE FROM versions WHERE article_id = ? AND print = ?', params: [id, print] },
    )
  }
  await runAll(db, statements)
}

const titleOf = ({ print }: Known) => print.split(' ')[0]

/** Takes apart what comes from the feed and what comes from the website. */
function partsOf(known: Known[]): Text[] {
  const prints = known.map(({ print }) => print.split(' '))
  // Many feeds send all of an article. Then its text is the one of the feed, wherever it comes from.
  const pages = new Set(prints.flatMap(([, text, whole]) => (whole && whole !== text ? whole : [])))
  const texts = known.map((one) => {
    const [title, text = '', whole] = one.print.split(' ')
    // A bookmark from another device has the whole article in place of what the feed sent.
    const isPage = pages.has(text)
    return { ...one, feed: isPage ? '' : `${title} ${text}`, page: whole || (isPage ? text : '') }
  })
  // The title of a bookmark can be newer than its text as well.
  const isMixed = (one: Omit<Text, 'isMixed'>) =>
    one.feed === ''
      ? texts.some((other) => other.feed && titleOf(other) === titleOf(one))
      : one.page !== '' &&
        texts.some((other) => other.feed === one.feed && other.page && other.page !== one.page) &&
        texts.some((other) => other.feed && other.feed !== one.feed && other.page === one.page)
  return texts.map((one) => ({ ...one, isMixed: isMixed(one) }))
}

/** A device that has not loaded the whole article still has the same text as one that has. */
const isSame = (a: Text, b: Text): boolean =>
  a.feed && b.feed
    ? a.feed === b.feed && (!a.page || !b.page || a.page === b.page)
    : a.page !== '' && a.page === b.page && titleOf(a) === titleOf(b)

/** SQL for since when an article has the text that is here, for its alias `a`. */
const hereSince = (a: string) => `coalesce(${a}.edited_at, max(${a}.fetched_at,
  CASE WHEN ${a}.full_content IS NULL OR ${a}.full_outdated = 1 THEN 0 ELSE ifnull(${a}.full_at, 0) END))`

/**
 * The text that counts now, for the article alias `a`. A whole text from before the last edit belongs to the older
 * version. That of a bookmark from another device can do so as well, although this device has seen no edit.
 */
const present = `a.id, a.title, a.content, CASE WHEN a.full_outdated = 1 OR (a.full_outdated = 2 AND a.full_at IS NULL
    AND EXISTS (SELECT 1 FROM versions v WHERE v.article_id = a.id AND v.full_content = a.full_content AND v.content <> a.content))
  THEN NULL ELSE a.full_content END AS whole,
  ${hereSince('a')} AS at`

/** All that this person's devices know of these articles. `isBrief` leaves out the texts themselves. */
async function knownOf(db: Db, userId: string, ids: string[], isBrief = false): Promise<Known[]> {
  const list = JSON.stringify(ids)
  await renewPrints(db, ids)
  const [older, now] = await Promise.all([
    db.all<Omit<Known, 'isHere' | 'isOwn'> & { userId: string }>(
      `SELECT article_id AS id, user_id AS userId, print, at, back_at AS backAt, title,
        ${isBrief ? 'NULL AS content, NULL AS whole' : 'content, full_content AS whole'}
        FROM versions WHERE article_id IN (SELECT value FROM json_each(?)) AND user_id IN ('', ?)`,
      [list, userId],
    ),
    db.all<Version & { id: string }>(
      `SELECT ${present} FROM articles a WHERE a.id IN (SELECT value FROM json_each(?))`,
      [list],
    ),
  ])
  const known = older.map(
    ({ userId, ...version }): Known => ({ ...version, isHere: false, isOwn: !userId }),
  )
  for (const text of now) {
    await breathe()
    known.push({ ...text, print: printOf(text), backAt: null, isHere: true, isOwn: false })
  }
  return known
}

/** Besides the first one, only so many of the newest ones stay. A live blog changes a hundred times a day. */
const newest = 11

const firstOf = (texts: Text[]) => Math.min(...texts.map(({ at }) => at))

/**
 * A device can load an article again before its feed brings the edit, or have it only from a bookmark. When another
 * device had the edit from the feed by then, without the whole article, the two belong together.
 */
function editOf(loaded: Text[], all: Text[][]): Text[] | undefined {
  const [one] = loaded
  if (!one?.page || one.print.split(' ')[1] === one.page) return undefined
  const older = all.filter((texts) => texts !== loaded && texts[0]?.feed === one.feed).map(firstOf)
  const since = one.feed ? Math.min(...older) : 0
  return all
    .filter(
      (texts) =>
        texts[0] &&
        texts.every(({ page }) => !page) &&
        (one.feed || titleOf(texts[0]) === titleOf(one)) &&
        firstOf(texts) > since &&
        firstOf(texts) <= firstOf(loaded),
    )
    .sort((a, b) => firstOf(b) - firstOf(a))[0]
}

/** Puts the same texts together. */
function textsOf(known: Known[]): Text[][] {
  const texts: Text[][] = []
  // Those with the whole article come first. One without it may be the same as several, and then it is the oldest.
  const rank = ({ print, feed, isMixed }: Text) =>
    print.endsWith(' ') ? 2 : Number(isMixed || !feed)
  for (const one of partsOf(known).sort((a, b) => rank(a) - rank(b) || a.at - b.at)) {
    const same =
      texts.find(([first]) => first && isSame(first, one)) ??
      texts.find(([first]) => one.isMixed && first?.page === one.page)
    if (same) same.push(one)
    else texts.push([one])
  }
  for (const loaded of texts) {
    const edit = editOf(loaded, texts)
    if (edit) edit.push(...loaded.splice(0).map((one) => ({ ...one, isMixed: true })))
  }
  return texts.filter(({ length }) => length > 0)
}

/** When each text came back after another one, as far as the devices noticed. */
function returnsOf(all: Text[][]): Map<Text[], number[]> {
  const isMine = ({ isOwn, isHere }: Text) => isOwn || isHere
  const returns = new Map(
    all.map((texts) => [
      texts,
      texts.flatMap((text) => (text.backAt && !isMine(text) ? [text.backAt] : [])),
    ]),
  )
  // A device knows the order of what it saw itself, even when another one had the later text before.
  for (const isSeen of [isMine, ({ isSent }: Text) => isSent === true]) {
    const seen = all
      .flatMap((texts) =>
        texts
          .filter(isSeen)
          .flatMap(({ at, backAt }) => [at, ...(backAt ? [backAt] : [])])
          .map((at) => ({ at, texts })),
      )
      .sort((a, b) => a.at - b.at)
    let last: { at: number; texts: Text[] } | undefined
    for (const { at, texts } of seen) {
      if (last?.texts === texts) continue
      const isBack = last && firstOf(texts) <= last.at
      if (isBack) returns.get(texts)?.push(at)
      last = { at: isBack ? at : firstOf(texts), texts }
    }
  }
  return returns
}

/**
 * What an article said one after the other, the oldest first. What several devices fetched is one text, and counts from
 * when the first of them had it.
 */
function historyOf(known: Known[]): { at: number; texts: Text[] }[] {
  const all = textsOf(known)
  const returns = returnsOf(all)
  const timesOf = (texts: Text[]) => [firstOf(texts), ...(returns.get(texts) ?? [])]
  // Several devices notice the same return one after the other. The first of them counts, unless there was another text
  // in between.
  const backOf = (texts: Text[]) => {
    const others = all.filter((other) => other !== texts).flatMap(timesOf)
    const [last = 0, ...earlier] = (returns.get(texts) ?? []).sort((a, b) => b - a)
    return earlier.reduce(
      (back, time) => (others.some((other) => time < other && other < last) ? back : time),
      last,
    )
  }
  const history = all
    .filter((same) => same.some(({ title }) => title !== null))
    .flatMap((texts) => {
      const at = firstOf(texts)
      const backAt = backOf(texts)
      return [{ at, texts }, ...(backAt > at ? [{ at: backAt, texts }] : [])]
    })
    .sort((a, b) => a.at - b.at || ((a.texts[0]?.print ?? '') < (b.texts[0]?.print ?? '') ? -1 : 1))
    .filter(({ texts }, index, all) => texts !== all[index - 1]?.texts)
  return history.length > newest + 2
    ? [...history.slice(0, 1), ...history.slice(-newest - 1)]
    : history
}

/** Of the same texts, the one that says the most. The whole article may be from another one. */
function bestOf(texts: Text[]): Text | undefined {
  const [best, ...others] = texts
    .filter(({ title }) => title !== null)
    .sort(
      (a, b) =>
        Number(a.isMixed || !a.feed) - Number(b.isMixed || !b.feed) ||
        Number(b.whole !== null) - Number(a.whole !== null) ||
        Number(b.isHere) - Number(a.isHere),
    )
  const whole = best?.whole ?? others.find(({ whole }) => whole !== null)?.whole ?? null
  return best && { ...best, whole }
}

/** Keeps the texts of these articles, which are about to be replaced. */
export async function keepVersions(db: Db, ids: string[]): Promise<Statement[]> {
  if (ids.length === 0) return []
  await renewPrints(db, ids)
  const rows = await db.all<Version & { id: string }>(
    `SELECT ${present} FROM articles a WHERE a.id IN (SELECT value FROM json_each(?))`,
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

/** SQL for since when the text is known that is here. It is earlier than the edit while only another device has the new one. */
export const hereAt = (a: string, m: string) => `coalesce(${m}.here_at, ${hereSince(a)})`

/** SQL for since when the text is known that this person has read last. Without that, the time of the reading. */
export const readTextAt = (m: string) => `coalesce(${m}.text_at, ${m}.updated_at)`

/** The same as a new value for an entry that changes in another way. Null when the article was never opened. */
export const sameTextAt = `CASE WHEN marks.opened_at IS NOT NULL THEN ${readTextAt('marks')} END`

/**
 * A whole text can come long after the bookmark or the edit that it belongs to. This makes it a change of today, which
 * the next round of syncing sends. A device says so of what it has loaded itself, and a server also of what a device
 * sent, for the others. Versions belong to one person, and an article to all who read it.
 */
export const passOn = (id: string, now: number, userId?: string): Statement => ({
  sql: `UPDATE marks SET whole_at = ? WHERE article_id = ? ${userId ? 'AND user_id = ?' : ''}`,
  params: [now, id, ...(userId ? [userId] : [])],
})

/** SQL for whether an article was edited after someone read it. */
const isEditedSince = `(marks.opened_at IS NOT NULL AND ${readTextAt('marks')} <
  coalesce(marks.edited_at, (SELECT a.edited_at FROM articles a WHERE a.id = marks.article_id)))`

/** SQL that remembers which text someone knew when they read a newer one. */
export const rememberKnown = `known_at = CASE WHEN ${isEditedSince} THEN ${readTextAt('marks')} ELSE marks.known_at END`

/** SQL for whether someone is reading such an edit now. */
export const readsEdit = `(${isEditedSince} AND ${readTextAt('marks')} < excluded.text_at)`

const editStatement = (userId: string, id: string, known: Known[]): Statement => {
  const history = historyOf(known)
  const here = history.findLast(({ texts }) => texts.some(({ isHere }) => isHere))
  const times = history.length > 1 ? [history.at(-1)?.at ?? null, here?.at ?? null] : [null, null]
  return {
    sql: 'UPDATE marks SET edited_at = ?, here_at = ? WHERE user_id = ? AND article_id = ?',
    params: [...times, userId, id],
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

/** The title that an article had at this time, when that is known. */
export async function titleAt(
  db: Db,
  userId: string,
  id: string,
  time: number,
): Promise<string | undefined> {
  const [row] = await db.all<{ title: string }>(
    `SELECT title FROM versions WHERE article_id = ? AND user_id IN ('', ?) AND at <= ? AND title IS NOT NULL
      ORDER BY at DESC LIMIT 1`,
    [id, userId, time],
  )
  return row?.title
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
    `SELECT m.article_id AS id FROM marks m WHERE m.user_id = ? AND m.saved_at > 0 AND ${hasVersions}
      UNION SELECT m.article_id FROM marks m WHERE m.user_id = ? AND m.whole_at > ? AND m.opened_at IS NOT NULL AND ${hasVersions}
      UNION SELECT m.article_id FROM ${editedAfter} WHERE m.opened_at IS NOT NULL`,
    [userId, userId, since, since, userId, since, userId],
  )
  return versionsToSend(db, userId, wanted)
}

/** The same for what was edited, opened, kept or loaded as a whole after a point in time. */
export async function changedVersions(
  db: Db,
  userId: string,
  since: number,
): Promise<SentVersion[]> {
  const isSent = '(m.opened_at IS NOT NULL OR m.saved_at IS NOT NULL)'
  const wanted = await db.all<{ id: string }>(
    `SELECT m.article_id AS id FROM marks m WHERE m.user_id = ? AND m.updated_at > ? AND ${isSent} AND ${hasVersions}
      UNION SELECT m.article_id FROM marks m WHERE m.user_id = ? AND m.saved_at > ? AND ${hasVersions}
      UNION SELECT m.article_id FROM marks m WHERE m.user_id = ? AND m.whole_at > ? AND ${isSent} AND ${hasVersions}
      UNION SELECT m.article_id FROM ${editedAfter} WHERE ${isSent}`,
    [userId, since, userId, since, userId, since, since, userId, since, userId],
  )
  return versionsToSend(db, userId, wanted)
}

const hasVersions = `EXISTS (SELECT 1 FROM versions v WHERE v.article_id = m.article_id AND v.user_id IN ('', m.user_id))`
// With UNION, or without CROSS, SQLite goes through all articles and all marks instead of the few that were edited.
const editedAfter = `(SELECT id FROM articles WHERE edited_at > ?
    UNION ALL SELECT article_id FROM versions WHERE user_id = ? AND max(at, ifnull(back_at, 0)) > ?) e
  CROSS JOIN marks m ON m.user_id = ? AND m.article_id = e.id`

async function versionsToSend(
  db: Db,
  userId: string,
  wanted: { id: string }[],
): Promise<SentVersion[]> {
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

/** What another device of this person had and this one did not. */
export async function versionStatements(
  db: Db,
  userId: string,
  versions: SentVersion[],
  now: number,
  isServer: boolean,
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
      // A clock that was wrong for a moment must not make it the newest one for years.
      const at = Math.min(version.at, now)
      const backAt = version.backAt && Math.min(version.backAt, now)
      const print = printOf(version)
      // Then only the time is new.
      const isOwn = known.some((one) => one.isOwn && one.print === print)
      const text = isOwn ? { title: null, content: null, whole: null } : version
      news.push({ ...text, id, print, at, backAt, isHere: false, isOwn: false, isSent: true })
    }
    const all = [...known, ...news]
    const history = historyOf(all)
    if (outlineOf(history) === outlineOf(historyOf(known))) continue
    // What is stored for a text is what all devices together know about it.
    const backAt = ({ print }: Known) => {
      const times = history.filter(({ texts }) => texts.some((text) => text.print === print))
      return times.length > 1 ? (times.at(-1)?.at ?? null) : null
    }
    const kept = new Set(history.flatMap(({ texts }) => texts.map(({ print }) => print)))
    statements.push(
      ...news
        .filter(({ print }) => kept.has(print))
        .map((version) => insertion(userId, { ...version, backAt: backAt(version) })),
      {
        sql: `DELETE FROM versions WHERE article_id = ? AND user_id = ? AND print NOT IN (SELECT value FROM json_each(?))`,
        params: [id, userId, JSON.stringify([...kept])],
      },
      editStatement(userId, id, all),
      ...(isServer && list.some(({ whole }) => whole !== null) ? [passOn(id, now, userId)] : []),
    )
  }
  return statements
}

/** Two histories with the same one say the same. */
const outlineOf = (history: ReturnType<typeof historyOf>) =>
  history
    .map(({ at, texts }) => `${at} ${[...new Set(texts.map(({ print }) => print))].sort()}`)
    .join('\n')

const insertion = (userId: string, version: Known): Statement => ({
  sql: `INSERT INTO versions (article_id, user_id, print, at, back_at, title, content, full_content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (article_id, user_id, print) DO UPDATE SET at = min(versions.at, excluded.at),
    back_at = excluded.back_at,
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
