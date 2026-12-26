import { collect } from './breathe.ts'
import { articleCommands } from './commands/articles.ts'
import { isTeaser, loadWhole } from './commands/whole.ts'
import { type Context, UserError } from './context.ts'
import { first, type Put, parameters } from './db.ts'
import { hashId } from './id.ts'
import { loadInLine } from './in-line.ts'
import { mayLeave, mayTell } from './mail/privacy.ts'
import { type Measure, measuresOf, remember } from './measures.ts'
import { datedName, fileName, isoDay, itemFrom, summaryItem } from './saving.ts'
import { readSettings, type Settings } from './settings.ts'

/**
 * What a network drive shows: the articles of a person as Markdown files, in folders for each month. Nothing of it is
 * stored. A file is written whenever someone opens it or wants to know its size.
 */
export type DriveEntry = DriveFile | DriveFolder

export interface DriveFolder {
  name: string
  /** When something in it last appeared, where that is known. */
  changedAt(): Promise<number | undefined> | number | undefined
  /**
   * Everything in it. Whoever looks for one name may get only what could have it, and on the way to something deeper also
   * a folder that has nothing in it.
   */
  list(name?: string, isOnWay?: boolean): Promise<DriveEntry[]>
}

export interface DriveFile {
  name: string
  changedAt: number
  createdAt: number
  /** Nothing when the article has just gone. */
  measure(): Promise<Measure | undefined>
  /** For someone who opens it. */
  read(): Promise<(Measure & { content: Uint8Array<ArrayBuffer> }) | undefined>
}

export const isFolder = (entry: DriveEntry): entry is DriveFolder => 'list' in entry

interface Drive {
  context: Context
  settings: Settings
}

const hour = 3_600_000
const day = 24 * hour
/** Somewhere on earth, a day begins this much earlier than in London, or ends almost as much later. */
const shift = 14 * hour
/** No date can be later. */
const latest = 8.64e15
/** The whole text of these articles is loaded as soon as someone sees them in a folder. */
const fresh = 3 * day

/** Windows and macOS take "News" and "news" for the same, and macOS may write an "é" as two signs. */
const plain = (name: string) => name.normalize('NFC').toLowerCase()

export async function openDrive(context: Context): Promise<DriveFolder> {
  const { db, userId } = context
  const settings = await readSettings(db, userId)
  const drive = { context, settings }
  const last = (sql: string) => async () =>
    (await first<{ time: number }>(db, `${sql} DESC LIMIT 1`, [userId]))?.time
  const bookmarks: DriveFolder = {
    name: 'Bookmarks',
    changedAt: last(`SELECT m.saved_at AS time FROM marks m JOIN articles a ON a.id = m.article_id
      WHERE m.user_id = ? AND m.saved_at IS NOT NULL AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)
        AND m.muted = 0 AND ${mayLeave('a', 'm.user_id')} ORDER BY m.saved_at`),
    list: (...look) => articleMonths(drive, isKept(userId), look),
  }
  const followed: DriveFolder = {
    name: 'Feeds',
    changedAt:
      last(`SELECT f.last_article_at AS time FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
      WHERE s.user_id = ? AND s.deleted = 0 AND ${mayLeave('s', 's.user_id')} ORDER BY f.last_article_at`),
    list: () => feeds(drive),
  }
  const summaries: DriveFolder = {
    name: 'Summaries',
    changedAt: last(
      `SELECT y.created_at AS time FROM summaries y WHERE ${isShown} ORDER BY y.created_at`,
    ),
    list: (...look) => summaryMonths(drive, look),
  }
  return {
    name: 'Flugpost',
    changedAt: () => undefined,
    list: async () => [bookmarks, followed, ...(settings.markdown.summaries ? [summaries] : [])],
  }
}

/** Follows the names of a path from folder to folder. */
export async function findIn(root: DriveFolder, path: string[]): Promise<DriveEntry | undefined> {
  let entry: DriveEntry = root
  for (const [index, name] of path.entries()) {
    if (!isFolder(entry)) return undefined
    const inside: DriveEntry[] = await entry.list(name, index < path.length - 1)
    // Only once, because a long name can take a while.
    const wanted = plain(name)
    const next = inside.find((one) => plain(one.name) === wanted)
    if (!next) return undefined
    entry = next
  }
  return entry
}

/** What came first has the name for itself, and what has the same one later gets a few signs more. */
function apart<Row extends { id: string; name: string }>(rows: Row[]): Row[] {
  const taken = new Set<string>()
  const isFree = (name: string) => !taken.has(plain(name))
  const nameOf = ({ id, name }: Row) => {
    if (isFree(name)) return name
    const mark = hashId(id)
    return [mark.slice(0, 4), mark].map((sign) => `${name} (${sign})`).find(isFree) ?? mark
  }
  return rows.map((row) => {
    const name = nameOf(row)
    taken.add(plain(name))
    return { ...row, name }
  })
}

async function feeds(drive: Drive): Promise<DriveFolder[]> {
  const { db, userId } = drive.context
  const rows = await db.all<{
    id: string
    name: string
    folderId: string | null
    folder: string
    changedAt: number | null
  }>(
    `SELECT s.feed_id AS id, coalesce(s.title, f.title) AS name, o.id AS folderId, o.name AS folder,
      f.last_article_at AS changedAt FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
      LEFT JOIN folders o ON o.user_id = s.user_id AND o.id = s.folder_id AND o.deleted = 0
      WHERE s.user_id = ? AND s.deleted = 0 AND ${mayLeave('s', 's.user_id')} ORDER BY s.added_at, s.feed_id`,
    [userId],
  )
  const asFolder = ({ id, name, changedAt }: (typeof rows)[number]) => ({
    id,
    name: fileName(name),
    changedAt: () => changedAt ?? undefined,
    list: (...look: Look) => articleMonths(drive, isFrom(id), look),
  })
  const folders = Map.groupBy(rows, ({ folderId }) => folderId)
  return apart(
    [...folders].flatMap(([id, inside]) => {
      const list = inside.map(asFolder)
      if (id === null) return list
      const name = fileName(inside[0]?.folder ?? '')
      const newest = Math.max(...inside.map(({ changedAt }) => changedAt ?? 0)) || undefined
      return [{ id, name, changedAt: () => newest, list: async () => apart(list) }]
    }),
  )
}

/** SQL that tells which articles a folder has, for the alias `a`. */
type Scope = (put: Put) => string

const isFrom =
  (feedId: string): Scope =>
  (put) =>
    `a.feed_id = ${put(feedId)}`

const isKept =
  (userId: string): Scope =>
  (put) =>
    `a.id IN (SELECT k.article_id FROM marks k WHERE k.user_id = ${put(userId)}
      AND (k.bookmarked_at IS NOT NULL OR k.note IS NOT NULL)) AND ${mayLeave('a', put(userId))}`

type Look = Parameters<DriveFolder['list']>

/** A folder with thousands of files is slow everywhere, and Windows does not even open it. So each month has its own. */
async function months(
  { settings }: Drive,
  [name, isOnWay]: Look,
  daysOf: (from: number, until: number) => Promise<{ first: number; last: number }[]>,
  list: (month: string, name?: string) => Promise<DriveFile[]>,
): Promise<DriveFolder[]> {
  const asFolder = (month: string, changedAt?: number): DriveFolder => ({
    name: month,
    changedAt: () => changedAt,
    // Programs look for many names that nothing here can have, such as desktop.ini.
    list: async (file) =>
      file === undefined || /^\d{4}-\d\d-\d\d /.test(file) ? list(month, file) : [],
  })
  if (name !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(name)) return []
  // A program that copies everything comes by here for each file, and all other months are nothing to it.
  if (name !== undefined && isOnWay) return [asFolder(name)]
  const [from, until] = name === undefined ? [-latest, latest] : timesOf(name)
  const newest = new Map<string, number>()
  // Whole days, so that a month is as old as in the list of all.
  for (const { first, last } of await daysOf(
    Math.floor(from / day) * day,
    Math.ceil(until / day) * day - 1,
  ))
    for (const time of [first, last]) {
      const month = isoDay(time, settings.timeZone).slice(0, 7)
      newest.set(month, Math.max(newest.get(month) ?? 0, time))
    }
  return [...newest].map(([month, time]) => asFolder(month, time))
}

/** When something in the folder of a month can be from. Of one file, the name tells the day. */
function timesOf(month: string, name?: string): [from: number, until: number] {
  if (name === undefined) {
    const from = Date.parse(`${month}-01`)
    return [from - shift, from + 31 * day + shift]
  }
  const from = Date.parse(name.slice(0, 10))
  return [from - shift, from + day + shift]
}

const articleMonths = (drive: Drive, scope: Scope, look: Look): Promise<DriveFolder[]> => {
  const { db, userId } = drive.context
  return months(
    drive,
    look,
    (from, until) => {
      const { params, put } = parameters()
      return db.all(
        `SELECT min(a.published_at) AS first, max(a.published_at) AS last FROM articles a
          LEFT JOIN marks m INDEXED BY marks_state ON m.user_id = ${put(userId)} AND m.article_id = a.id
          WHERE ${scope(put)} AND a.published_at BETWEEN ${put(from)} AND ${put(until)} AND ifnull(m.muted, 0) = 0
          GROUP BY a.published_at / ${day}`,
        params,
      )
    },
    (month, name) => articles(drive, scope, month, name),
  )
}

interface Row {
  id: string
  title: string
  time: number
  changedAt: number
  /** Everything that the text of the file can depend on, or its length. */
  print: string
}

interface ArticleRow extends Row {
  savedAt: number | null
  /** What someone chose for the feed: whether the website is asked for the whole article. */
  always: number | null
}

async function articles(drive: Drive, scope: Scope, month: string, name?: string) {
  const { db, userId, now } = drive.context
  const { params, put } = parameters()
  const [from, until] = timesOf(month, name)
  const rows = await db.all<ArticleRow>(
    `SELECT a.id, coalesce(t.title, a.title) AS title, a.published_at AS time, m.bookmarked_at AS savedAt,
      s.options ->> 'fullText' AS always,
      max(a.fetched_at, ifnull(a.edited_at, 0), ifnull(a.full_at, 0), ifnull(m.saved_at, 0), ifnull(t.created_at, 0),
        ifnull(m.bookmark_changed_at, 0), ifnull(m.note_changed_at, 0), ifnull(m.original_changed_at, 0)) AS changedAt,
      json_array(s.options ->> 'fullText', a.fetched_at, a.title, a.url, a.author, a.tags, a.discussion, a.words, a.edited_at, a.full_at, a.full_outdated,
        octet_length(a.excerpt), octet_length(a.content), octet_length(a.full_content), coalesce(s.title, f.title),
        m.bookmarked_at, ifnull(m.note_changed_at, 0), octet_length(m.note),
        t.created_at, t.title, octet_length(t.excerpt), t.model,
        (SELECT group_concat(o.discussion) FROM articles o
          CROSS JOIN subscriptions x ON x.user_id = ${put(userId)} AND x.feed_id = o.feed_id AND x.deleted = 0
          LEFT JOIN marks k ON k.user_id = ${put(userId)} AND k.article_id = o.id
          WHERE o.story_id = a.story_id AND o.id <> a.id AND ifnull(k.muted, 0) = 0)) AS print
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      LEFT JOIN subscriptions s ON s.user_id = ${put(userId)} AND s.feed_id = a.feed_id
      LEFT JOIN marks m ON m.user_id = ${put(userId)} AND m.article_id = a.id
      LEFT JOIN ai_texts t ON t.user_id = ${put(userId)} AND t.article_id = a.id AND t.hidden = 0
      WHERE ${scope(put)} AND a.published_at BETWEEN ${put(from)} AND ${put(until)}
        AND ifnull(m.muted, 0) = 0 ORDER BY a.n`,
    params,
  )
  return files(
    drive,
    month,
    rows,
    async ({ id, savedAt, always }) => {
      const article = await articleCommands['articles.get'].run(drive.context, { id })
      const { more, full } = article
      return {
        content: itemFrom(article, drive.settings, savedAt).file.content,
        isPart: !full && more === 'likely' && (always === null ? isTeaser(article) : always === 1),
      }
    },
    (row, isOpened) => {
      if (isOpened || row.time > now() - fresh) askForRest(drive, row, isOpened)
    },
  )
}

/**
 * Of a teaser, the rest comes from the website, as in the app. Nobody waits for it, because programs take a file that
 * became longer since they looked into its folder for a broken one. So it is there the next time.
 */
function askForRest(
  { context, settings }: Drive,
  { id, always }: ArticleRow,
  isOpened: boolean,
): void {
  if (settings.markdown.fullText && (always === null ? settings.wholeArticles : always))
    // A website that could not show it may do so in a while, but not each time that a program looks into the folder.
    loadInLine(
      context.db,
      id,
      () => loadWhole(context, { id, again: false }, false),
      isOpened ? hour : day,
    )
}

/** SQL that tells which summaries of a person the drive has, for the alias `y`. */
const isShown = `y.user_id = ? AND y.deleted = 0 AND y.kind <> 'visit' AND ${mayTell('y', 'y.user_id')}`

const summaryMonths = (drive: Drive, look: Look): Promise<DriveFolder[]> => {
  const { db, userId } = drive.context
  return months(
    drive,
    look,
    (...times) =>
      db.all(
        `SELECT min(y.ends_at) AS first, max(y.ends_at) AS last FROM summaries y
          WHERE ${isShown} AND y.ends_at BETWEEN ? AND ? GROUP BY y.ends_at / ${day}`,
        [userId, ...times],
      ),
    async (month, name) => {
      const rows = await db.all<Row>(
        `SELECT y.id, y.title, y.ends_at AS time, y.created_at AS changedAt,
          json_array(y.title, y.topic, y.model, y.created_at, octet_length(y.content), octet_length(y.sources)) AS print
          FROM summaries y WHERE ${isShown} AND y.ends_at BETWEEN ? AND ? ORDER BY y.created_at, y.id`,
        [userId, ...timesOf(month, name)],
      )
      return files(drive, month, rows, async ({ id }) => {
        const { file } = await summaryItem(drive.context, id, drive.settings)
        return { content: file.content, isPart: false }
      })
    },
  )
}

async function files<Found extends Row>(
  { context, settings }: Drive,
  month: string,
  rows: Found[],
  write: (row: Found) => Promise<{ content: string; isPart: boolean }>,
  askForRest?: (row: Found, isOpened: boolean) => void,
): Promise<DriveFile[]> {
  const { db, userId } = context
  const { markdown, timeZone } = settings
  const measures = measuresOf(db)
  const { known, corrected } = measures
  const named = await collect(
    (function* () {
      for (const row of rows) yield { ...row, name: datedName(row.title, row.time, timeZone) }
    })(),
  )
  return apart(named.filter(({ name }) => name.startsWith(month))).map((row) => {
    const { id, name, time, changedAt } = row
    const key = `${userId} ${id}`
    const parts = [row.print, corrected.get(id), name, markdown, timeZone]
    const printOf = () => hashId(JSON.stringify(parts))
    const make = async (isOpened: boolean) => {
      const text = await write(row).catch((error) => {
        if (error instanceof UserError && error.status === 404) return undefined
        throw error
      })
      if (!text) return undefined
      const { isPart } = text
      if (isPart) askForRest?.(row, isOpened)
      const content = encoder.encode(text.content)
      const measure = { size: content.length, tag: hashId(text.content) }
      remember(measures, key, { print: printOf(), measure, isPart })
      return { measure, content }
    }
    return {
      name: `${name}.md`,
      changedAt,
      createdAt: time,
      async measure() {
        const last = known.get(key)
        if (last?.print !== printOf()) return (await make(false))?.measure
        if (last.isPart) askForRest?.(row, false)
        return last.measure
      },
      async read() {
        const made = await make(true)
        return made && { ...made.measure, content: made.content }
      },
    }
  })
}

const encoder = new TextEncoder()
