import { type Article, articleCommands } from './commands/articles.ts'
import { isTeaser, loadWhole } from './commands/whole.ts'
import { type Context, UserError } from './context.ts'
import { type Db, first, type Put, parameters } from './db.ts'
import { hashId } from './id.ts'
import { loadInLine } from './in-line.ts'
import { mayLeave, mayTell } from './mail/privacy.ts'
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
  changedAt?: number
  /** Everything in it. Whoever looks for one name may get only what could have it. */
  list(name?: string): Promise<DriveEntry[]>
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

interface Measure {
  /** In bytes */
  size: number
  /** Another text has another one. */
  tag: string
}

export const isFolder = (entry: DriveEntry): entry is DriveFolder => 'list' in entry

interface Drive {
  context: Context
  settings: Settings
}

const day = 86_400_000
/** The shortest month is longer. So of all articles of such a span, the first and the last name every month. */
const span = 27 * day
/** Somewhere on earth, a day begins this much earlier than in London, or ends almost as much later. */
const shift = 14 * 3_600_000
/** The whole text of these articles is loaded as soon as someone sees them in a folder. */
const fresh = 3 * day

/** Windows and macOS take "News" and "news" for the same, and macOS may write an "é" as two signs. */
const plain = (name: string) => name.normalize('NFC').toLowerCase()

export async function openDrive(context: Context): Promise<DriveFolder> {
  const { db, userId } = context
  const settings = await readSettings(db, userId)
  const drive = { context, settings }
  return {
    name: 'Flugpost',
    async list() {
      const last = await first<Record<'kept' | 'fed' | 'told', number | null>>(
        db,
        `SELECT (SELECT max(saved_at) FROM marks WHERE user_id = ? AND saved_at IS NOT NULL) AS kept,
          (SELECT max(f.last_article_at) FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
            WHERE s.user_id = ? AND s.deleted = 0 AND ${mayLeave('s', 's.user_id')}) AS fed,
          (SELECT max(created_at) FROM summaries WHERE user_id = ? AND deleted = 0) AS told`,
        [userId, userId, userId],
      )
      const folder = (
        name: string,
        changedAt: number | null | undefined,
        list: DriveFolder['list'],
      ) => ({
        name,
        changedAt: changedAt ?? undefined,
        list,
      })
      return [
        folder('Bookmarks', last?.kept, () => articleMonths(drive, isKept(userId))),
        folder('Feeds', last?.fed, () => feeds(drive)),
        ...(settings.markdown.summaries
          ? [folder('Summaries', last?.told, () => summaryMonths(drive))]
          : []),
      ]
    },
  }
}

/** Follows the names of a path from folder to folder. */
export async function findIn(root: DriveFolder, path: string[]): Promise<DriveEntry | undefined> {
  let entry: DriveEntry = root
  for (const name of path) {
    if (!isFolder(entry)) return undefined
    const inside: DriveEntry[] = await entry.list(name)
    const next = inside.find((one) => plain(one.name) === plain(name))
    if (!next) return undefined
    entry = next
  }
  return entry
}

/** What came first has the name for itself, and what has the same one later gets a few signs more. */
function apart<Row extends { id: string; name: string }>(rows: Row[]): Row[] {
  const taken = new Set<string>()
  return rows.map((row) => {
    const mark = hashId(row.id)
    const names = [row.name, `${row.name} (${mark.slice(0, 4)})`, `${row.name} (${mark})`]
    const name = names.find((one) => !taken.has(plain(one))) ?? mark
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
    changedAt: changedAt ?? undefined,
    list: () => articleMonths(drive, isFrom(id)),
  })
  const folders = Map.groupBy(rows, ({ folderId }) => folderId)
  return apart(
    [...folders].flatMap(([id, inside]) => {
      const list = inside.map(asFolder)
      if (id === null) return list
      const changedAt = Math.max(...inside.map((feed) => feed.changedAt ?? 0)) || undefined
      return [
        { id, name: fileName(inside[0]?.folder ?? ''), changedAt, list: async () => apart(list) },
      ]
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

/** A folder with thousands of files is slow everywhere, and Windows does not even open it. */
const months = (
  { settings }: Drive,
  spans: { first: number; last: number }[],
  list: (month: string, name?: string) => Promise<DriveFile[]>,
): DriveFolder[] => {
  const newest = new Map<string, number>()
  for (const time of spans.flatMap(({ first, last }) => [first, last])) {
    const month = isoDay(time, settings.timeZone).slice(0, 7)
    newest.set(month, Math.max(newest.get(month) ?? 0, time))
  }
  return [...newest].map(([month, changedAt]) => ({
    name: month,
    changedAt,
    list: (name) => list(month, name),
  }))
}

/** When something in the folder of a month can be from. Of one file, the name tells the day. */
function timesOf(month: string, name?: string): [from: number, until: number] {
  if (name === undefined) {
    const from = Date.parse(`${month}-01`)
    return [from - shift, from + 31 * day + shift]
  }
  // Programs look for many names that nothing here can have, such as desktop.ini.
  const from = Date.parse(/^\d{4}-\d\d-\d\d(?= )/.exec(name)?.[0] ?? '')
  return [from - shift, from + day + shift]
}

async function articleMonths(drive: Drive, scope: Scope): Promise<DriveFolder[]> {
  const { db, userId } = drive.context
  const { params, put } = parameters()
  const spans = await db.all<{ first: number; last: number }>(
    `SELECT min(a.published_at) AS first, max(a.published_at) AS last FROM articles a
      LEFT JOIN marks m INDEXED BY marks_state ON m.user_id = ${put(userId)} AND m.article_id = a.id
      WHERE ${scope(put)} AND ifnull(m.muted, 0) = 0 GROUP BY a.published_at / ${span}`,
    params,
  )
  return months(drive, spans, (month, name) => articles(drive, scope, month, name))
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
      max(a.fetched_at, ifnull(a.edited_at, 0), ifnull(a.full_at, 0), ifnull(m.saved_at, 0), ifnull(t.created_at, 0)) AS changedAt,
      json_array(a.title, a.url, a.author, a.tags, a.discussion, a.words, a.edited_at, a.full_at, a.full_outdated,
        octet_length(a.excerpt), octet_length(a.content), octet_length(a.full_content), coalesce(s.title, f.title),
        m.note_changed_at, octet_length(m.note), t.created_at, t.title, octet_length(t.excerpt), t.model,
        (SELECT group_concat(o.discussion) FROM articles o WHERE o.story_id = a.story_id AND o.id <> a.id)) AS print
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      LEFT JOIN subscriptions s ON s.user_id = ${put(userId)} AND s.feed_id = a.feed_id
      LEFT JOIN marks m ON m.user_id = ${put(userId)} AND m.article_id = a.id
      LEFT JOIN ai_texts t ON t.user_id = ${put(userId)} AND t.article_id = a.id AND t.hidden = 0
      WHERE ${scope(put)} AND a.published_at BETWEEN ${put(from)} AND ${put(until)} AND ifnull(m.muted, 0) = 0
      ORDER BY a.n`,
    params,
  )
  return files(drive, month, rows, async (row, isOpened) => {
    const { id, time, savedAt } = row
    const article = await articleCommands['articles.get'].run(drive.context, { id })
    if (isOpened || time > now() - fresh) askForRest(drive, row, article)
    return itemFrom(article, drive.settings, savedAt).file.content
  })
}

/**
 * Of a teaser, the rest comes from the website, as in the app. Nobody waits for it, because programs take a file that
 * became longer since they looked into its folder for a broken one. So it is there the next time.
 */
function askForRest({ context, settings }: Drive, { always }: ArticleRow, article: Article): void {
  const { id, more, full } = article
  const isWanted = always === null ? settings.wholeArticles && isTeaser(article) : always
  if (isWanted && !full && more === 'likely' && settings.markdown.fullText)
    loadInLine(context.db, id, () => loadWhole(context, { id, again: false }, false))
}

async function summaryMonths(drive: Drive): Promise<DriveFolder[]> {
  const { db, userId } = drive.context
  const isShown = `y.user_id = ? AND y.deleted = 0 AND y.kind <> 'visit' AND ${mayTell('y', 'y.user_id')}`
  const spans = await db.all<{ first: number; last: number }>(
    `SELECT min(y.ends_at) AS first, max(y.ends_at) AS last FROM summaries y WHERE ${isShown} GROUP BY y.ends_at / ${span}`,
    [userId],
  )
  return months(drive, spans, async (month, name) => {
    const rows = await db.all<Row>(
      `SELECT y.id, y.title, y.ends_at AS time, y.created_at AS changedAt,
        json_array(y.title, y.topic, y.model, y.created_at, octet_length(y.content), octet_length(y.sources)) AS print
        FROM summaries y WHERE ${isShown} AND y.ends_at BETWEEN ? AND ? ORDER BY y.created_at, y.id`,
      [userId, ...timesOf(month, name)],
    )
    return files(drive, month, rows, async ({ id }) => {
      const { file } = await summaryItem(drive.context, id, drive.settings)
      return file.content
    })
  })
}

/** Every look into a folder asks for the size of each file, which only its whole text can tell. */
const measures = new WeakMap<Db, Map<string, { print: string; measure: Measure }>>()
const mostMeasures = 50_000

function files<Found extends Row>(
  { context, settings }: Drive,
  month: string,
  rows: Found[],
  write: (row: Found, isOpened: boolean) => Promise<string>,
): DriveFile[] {
  const { db, userId } = context
  const { markdown, timeZone } = settings
  const known = measures.get(db) ?? new Map<string, { print: string; measure: Measure }>()
  measures.set(db, known)
  const named = rows.map((row) => ({ ...row, name: datedName(row.title, row.time, timeZone) }))
  return apart(named.filter(({ name }) => name.startsWith(month))).map((row) => {
    const { id, name, time, changedAt } = row
    const key = `${userId} ${id}`
    const print = hashId(JSON.stringify([row.print, name, markdown, timeZone]))
    const make = async (isOpened: boolean) => {
      const text = await write(row, isOpened).catch((error) => {
        if (error instanceof UserError && error.status === 404) return undefined
        throw error
      })
      if (text === undefined) return undefined
      const content = encoder.encode(text)
      const measure = { size: content.length, tag: hashId(text) }
      if (known.size > mostMeasures) known.clear()
      known.set(key, { print, measure })
      return { measure, content }
    }
    return {
      name: `${name}.md`,
      changedAt,
      createdAt: time,
      async measure() {
        const last = known.get(key)
        return last?.print === print ? last.measure : (await make(false))?.measure
      },
      async read() {
        const made = await make(true)
        return made && { ...made.measure, content: made.content }
      },
    }
  })
}

const encoder = new TextEncoder()
