import { isOtherText, isOtherTitle } from './content/edits.ts'
import { toHtml } from './content/html.ts'
import type { Node } from './content/nodes.ts'
import type { Db, Statement } from './db.ts'
import { hashId } from './id.ts'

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

type Stored = Version & { id: string }

/** Two texts with the same one are the same, whoever fetched them. */
const printOf = ({ title, content, whole }: Version) =>
  hashId(`${title}\n${content}\n${whole ?? ''}`)

/** The text that counts now, for the article alias `a`. A whole text from before the last edit belongs to the older version. */
const present = `a.id, coalesce(a.edited_at, a.fetched_at) AS at, a.title, a.content,
  CASE WHEN a.full_outdated = 1 THEN NULL ELSE a.full_content END AS whole`

/** Besides the first one, only so many of the newest ones stay. A live blog changes a hundred times a day. */
const newest = 11

/** Keeps the texts of these articles, which are about to be replaced. */
export async function keepVersions(db: Db, ids: string[]): Promise<Statement[]> {
  if (ids.length === 0) return []
  const rows = await db.all<Stored>(
    `SELECT ${present} FROM articles a WHERE a.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  )
  return rows.flatMap((version) => [insertion('', version), trimming('', version.id)])
}

const trimming = (userId: string, id: string): Statement => ({
  sql: `DELETE FROM versions WHERE article_id = ? AND user_id = ?
    AND at > (SELECT min(at) FROM versions WHERE article_id = ? AND user_id = ?)
    AND at <= (SELECT at FROM versions WHERE article_id = ? AND user_id = ? ORDER BY at DESC LIMIT 1 OFFSET ${newest})`,
  params: [id, userId, id, userId, id, userId],
})

/** `userId` is empty for what a feed or website brought here, and else the person whose other device had it. */
const insertion = (userId: string, version: Stored): Statement => ({
  sql: `INSERT INTO versions (article_id, user_id, print, at, title, content, full_content) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (article_id, user_id, print) DO UPDATE SET at = excluded.at WHERE excluded.at < versions.at`,
  params: [
    version.id,
    userId,
    printOf(version),
    version.at,
    version.title,
    version.content,
    version.whole,
  ],
})

/** SQL for when an article was edited, for its alias `a` and that of its marks. Another device may be the only one to know. */
export const editedAt = (a: string, m: string) => `coalesce(${a}.edited_at,
  (SELECT max(v.at) FROM versions v WHERE v.article_id = ${a}.id AND v.user_id = ${m}.user_id))`

/** All texts of an article, the newest first. What several devices fetched is one. `read` leaves out what must not be shown. */
export async function versionsOf(
  db: Db,
  userId: string,
  id: string,
  read: (html: string) => Node[],
): Promise<Version[]> {
  const rows = await db.all<Version>(
    `SELECT at, title, content, full_content AS whole FROM versions WHERE article_id = ? AND user_id IN ('', ?)
      UNION ALL SELECT at, title, content, whole FROM (SELECT ${present} FROM articles a WHERE a.id = ?) ORDER BY at`,
    [id, userId, id],
  )
  const versions: { at: number; title: string; content: Node[]; whole?: Node[] }[] = []
  for (const { at, title, content, whole } of rows) {
    const next = {
      at,
      title,
      content: read(content),
      whole: whole === null ? undefined : read(whole),
    }
    const last = versions.at(-1)
    const isSame =
      last &&
      !isOtherTitle(last.title, title) &&
      !isOtherText(last.content, next.content) &&
      !(last.whole && next.whole && isOtherText(last.whole, next.whole))
    if (!isSame) versions.push(next)
    // One of them may have more of the text.
    else last.whole ??= next.whole
  }
  return versions
    .map(({ at, title, content, whole }) => ({
      at,
      title,
      content: toHtml(content),
      whole: whole ? toHtml(whole) : null,
    }))
    .reverse()
}

/** For so long, devices tell each other about an edit. What someone keeps has no end. */
const sentDays = 30
/** In characters. Every device sends all of it whenever something changes. */
const room = 1_000_000

/**
 * The versions of articles that this person has opened or kept. Whatever else a feed edits is of no use on another
 * device, and would make every device send its file again all day long.
 */
export async function sentVersions(db: Db, userId: string, today: number): Promise<Stored[]> {
  const since = today - sentDays * day
  const rows = await db.all<Stored>(
    `WITH wanted AS MATERIALIZED (
        SELECT m.article_id AS id FROM (SELECT id FROM articles WHERE edited_at > ?
          UNION SELECT article_id FROM versions WHERE user_id = ? AND at > ?) e
          JOIN marks m ON m.user_id = ? AND m.article_id = e.id WHERE m.opened_at IS NOT NULL
        UNION SELECT article_id FROM marks WHERE user_id = ? AND saved_at IS NOT NULL)
      SELECT v.article_id AS id, v.at, v.title, v.content, v.full_content AS whole FROM wanted w
        JOIN versions v ON v.article_id = w.id AND v.user_id IN ('', ?)
      UNION ALL SELECT ${present} FROM wanted w JOIN articles a ON a.id = w.id WHERE a.edited_at IS NOT NULL`,
    [since, userId, since, userId, userId, userId],
  )
  const texts = new Map<string, Stored>()
  for (const row of rows) {
    const key = `${row.id} ${printOf(row)}`
    const known = texts.get(key)
    if (!known || row.at < known.at) texts.set(key, row)
  }
  // The order must not change by chance, or the file would count as new.
  const articles = [...Map.groupBy(texts.values(), ({ id }) => id)]
    .map(([id, list]) => ({
      id,
      list: list.sort((a, b) => a.at - b.at || (printOf(a) < printOf(b) ? -1 : 1)),
      at: Math.max(...list.map(({ at }) => at)),
    }))
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
  let size = 0
  return articles
    .filter(({ list }) => {
      size += list.reduce(
        (sum, { content, whole }) => sum + content.length + (whole?.length ?? 0),
        0,
      )
      return size <= room
    })
    .flatMap(({ list }) => list)
}

/** What another device of this person had and this one did not. */
export async function versionStatements(
  db: Db,
  userId: string,
  versions: Stored[],
): Promise<Statement[]> {
  if (versions.length === 0) return []
  const rows = await db.all<{ id: string; print: string; at: number }>(
    `SELECT article_id AS id, print, at FROM versions WHERE user_id IN ('', ?)
      AND article_id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify([...new Set(versions.map(({ id }) => id))])],
  )
  const here = new Map<string, number>()
  for (const { id, print, at } of rows) {
    const key = `${id} ${print}`
    here.set(key, Math.min(at, here.get(key) ?? at))
  }
  const news = versions.filter(
    (version) => version.at < (here.get(`${version.id} ${printOf(version)}`) ?? Infinity),
  )
  return [
    ...news.map((version) => insertion(userId, version)),
    ...[...new Set(news.map(({ id }) => id))].map((id) => trimming(userId, id)),
  ]
}
