import { htmlToText } from './content/text.ts'
import { countAll } from './counts.ts'
import { type Db, first, runAll, storageTrouble } from './db.ts'
import { hashId } from './id.ts'
import { isNoMail } from './mail/privacy.ts'
import { placeKey, stateKey } from './places.ts'
import { readAgain } from './prune.ts'
import { migrate, migrations } from './schema.ts'
import { indexAgainStatement } from './search.ts'

export interface Rescued {
  feeds: number
  articles: number
  bookmarks: number
  /** Whether all of the damaged file could be read. */
  isWhole: boolean
  /** Whether this device knows a place to sync. Then what is missing comes back from there by itself. */
  syncs: boolean
}

/**
 * Takes everything that can still be read in a damaged database over into a new one, which replaces it. The damaged file
 * stays as it is. When this was interrupted, doing it again goes on with the rest.
 */
export async function rescue(db: Db, file: string): Promise<Rescued> {
  // With this, SQLite also reads a file that was cut off or whose list of tables has a mistake.
  await db.all('PRAGMA writable_schema = ON')
  await db.all('PRAGMA foreign_keys = OFF')
  // Without room for the small file beside a database, the app opens it anew for each question, see db.rs in apps/desktop.
  // It would forget the damaged one every time.
  const keys = await first<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')
  if (keys?.foreign_keys !== 0) throw new Error('database or disk is full')
  const inFile = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    // The last try may have been interrupted.
    await db.all('DETACH DATABASE old').catch(() => {})
    try {
      await db.all('ATTACH DATABASE ? AS old', [file])
      return await work()
    } catch (error) {
      if (storageTrouble(error) === 'full') throw error
      return undefined
    } finally {
      await db.all('DETACH DATABASE old').catch(() => {})
    }
  }
  try {
    const version = await inFile(() =>
      first<{ version: number }>(db, 'SELECT max(version) AS version FROM old.schema_version'),
    )
    // The steps that the file has not seen yet follow when its rows are here.
    await migrate(db, version?.version || undefined)
    const tables = await db.all<{ name: string }>(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'
        AND name NOT GLOB '*_fts*' AND name NOT IN ('schema_version', 'read_counts')`,
    )
    // An interrupted rescue may have made tables already that the file is too old for.
    const steps = migrations.slice(0, version?.version || undefined).flat()
    const known = tables.filter(({ name }) =>
      steps.some((sql) => sql.startsWith(`CREATE TABLE ${name} (`)),
    )
    const lost = await inFile(async () => {
      let lost = 0
      for (const { name } of known) lost += (await copy(db, name)) || (await missing(db, name))
      if (lost > 0) await copyAddresses(db)
      return lost
    })
    await migrate(db)
    const isWhole = lost === 0
    await tidy(
      db,
      tables.map(({ name }) => name),
      isWhole,
    )
    const [found] = await db.all<Omit<Rescued, 'isWhole' | 'syncs'> & { syncs: number }>(
      `SELECT (SELECT count(*) FROM subscriptions WHERE deleted = 0) AS feeds, (SELECT count(*) FROM articles) AS articles,
        (SELECT count(*) FROM marks m JOIN articles a ON a.id = m.article_id WHERE m.bookmarked_at IS NOT NULL) AS bookmarks,
        EXISTS (SELECT 1 FROM settings WHERE key = ? AND value <> 'null') AS syncs`,
      [placeKey],
    )
    return { feeds: 0, articles: 0, bookmarks: 0, ...found, isWhole, syncs: found?.syncs === 1 }
  } finally {
    await db.all('PRAGMA foreign_keys = ON')
    await db.all('PRAGMA writable_schema = OFF')
  }
}

/** Rows that are taken at once. Where one of them cannot be read, the others are taken in smaller portions. */
const portion = 512
const parts = 8
/** After so many portions without a row that can be read, nothing more is expected. */
const patience = 64

/** Copies a table, and tells how many places in it could not be read. Whoever asks an index would trust a damaged one. */
async function copy(db: Db, table: string): Promise<number> {
  const names = await db.all<{ name: string }>(
    `SELECT name FROM pragma_table_info(?, 'main') INTERSECT SELECT name FROM pragma_table_info(?, 'old')`,
    [table, table],
  )
  if (names.length === 0) return 1
  const columns = names.map(({ name }) => name).join(', ')
  const rows = `FROM old.${table} NOT INDEXED WHERE rowid`
  const take = async (start: number, count: number, least: number): Promise<number> => {
    try {
      await db.all(
        `INSERT OR IGNORE INTO main.${table} (${columns}) SELECT ${columns} ${rows} BETWEEN ? AND ?`,
        [start, start + count - 1],
      )
      return 0
    } catch (error) {
      if (storageTrouble(error) === 'full') throw error
      if (count <= least) return count
      const size = count / parts
      const lost = await Promise.all(
        Array.from({ length: parts }, (_, index) => take(start + index * size, size, least)),
      )
      return lost.reduce((all, one) => all + one)
    }
  }
  let lost = 0
  let inVain = 0
  for (let at = 1; inVain < patience; at += portion) {
    const next = await first<{ id: number | null }>(db, `SELECT min(rowid) AS id ${rows} >= ?`, [
      at,
    ]).catch(() => ({ id: at }))
    if (!next?.id) break
    at = next.id
    let missing = await take(at, portion, portion / parts)
    // Most of the time, the damage is small. But in a file that was cut off, all the rest is missing.
    if (missing > 0 && (missing < portion || inVain < 2)) missing = await take(at, portion, 1)
    inVain = missing === portion ? inVain + 1 : 0
    lost += missing
  }
  return lost
}

/**
 * How many rows of a table only its indexes still know. When the power goes, a page can stay as it was some time before,
 * and SQLite reads it without an error. That can be a page of an index too, which then knows rows that were deleted. So
 * only those count that all indexes know.
 */
async function missing(db: Db, table: string): Promise<number> {
  const indexes = await db
    .all<{ name: string }>("SELECT name FROM pragma_index_list(?, 'old') WHERE partial = 0", [
      table,
    ])
    .catch(() => [])
  let least = Number.POSITIVE_INFINITY
  for (const { name } of indexes) {
    const row = await first<{ count: number }>(
      db,
      `SELECT count(*) AS count FROM old.${table} INDEXED BY ${name}
        WHERE rowid NOT IN (SELECT rowid FROM old.${table} NOT INDEXED)`,
    ).catch(() => undefined)
    if (row) least = Math.min(least, row.count)
  }
  return Number.isFinite(least) ? least : 0
}

/** The index of their addresses is a second list of all feeds, and the address says which feed it is. */
async function copyAddresses(db: Db): Promise<void> {
  const feeds = await db
    .all<{ url: string }>('SELECT url FROM old.feeds INDEXED BY sqlite_autoindex_feeds_2')
    .catch(() => [])
  await runAll(
    db,
    feeds
      .filter(({ url }) => URL.canParse(url) && url.startsWith('http'))
      .map(({ url }) => ({
        sql: 'INSERT OR IGNORE INTO feeds (id, url, fetch_url, title) VALUES (?, ?, ?, ?)',
        params: [hashId(url), url, url, new URL(url).host],
      })),
  )
}

/** What someone wants to keep of the feeds that are lost. */
const strays = `FROM articles WHERE feed_id NOT IN (SELECT id FROM feeds) AND ${isNoMail('id')}
  AND id IN (SELECT article_id FROM marks WHERE bookmarked_at IS NOT NULL OR note IS NOT NULL)`

/** Makes everything fit together again: what belonged to a lost row, the numbers of unread articles, and the search. */
async function tidy(db: Db, tables: string[], isWhole: boolean): Promise<void> {
  await runAll(db, [
    ...(isWhole
      ? []
      : [
          // Bookmarks and notes stay without their feed too, which takes them back when it comes again. Emails are still in
          // their mailbox, and only their feed keeps them private.
          {
            sql: `INSERT OR IGNORE INTO feeds (id, url, fetch_url, title) SELECT DISTINCT 'lost', 'lost:', '', 'Unknown feed' ${strays}`,
          },
          { sql: `UPDATE articles SET feed_id = 'lost' WHERE id IN (SELECT id ${strays})` },
          // Only a feed that somebody follows is visited and has more than bookmarks. Its folder and name are lost here,
          // but every other device knows better.
          {
            sql: `INSERT INTO subscriptions (user_id, feed_id, added_at, updated_at) SELECT 'local', id, 0, 0 FROM feeds
              WHERE id NOT IN (SELECT feed_id FROM subscriptions) AND id <> 'lost'
              AND (fetched_at IS NOT NULL OR id IN (SELECT feed_id FROM articles))`,
          },
          {
            sql: `UPDATE feeds SET etag = NULL, last_modified = NULL, next_fetch_at = 0, ${readAgain} WHERE mail IS NULL`,
          },
        ]),
    ...tables.map((name) => ({
      sql: `DELETE FROM ${name} WHERE rowid IN (SELECT "rowid" FROM pragma_foreign_key_check(?))`,
      params: [name],
    })),
    // Pictures of emails do not name their article as one that has to be there, see prune.ts.
    { sql: 'DELETE FROM mail_pictures WHERE article_id NOT IN (SELECT id FROM articles)' },
    // The place to sync seems to know everything that this device has. It has to tell all of it once more.
    { sql: "UPDATE settings SET value = 'null' WHERE key = ?", params: [stateKey] },
    ...countAll.map((sql) => ({ sql })),
  ])
  let last = 0
  for (;;) {
    const articles = await db.all<{ n: number; id: string; html: string }>(
      // This takes most of the time, so whoever goes on with a rescue does not begin it anew.
      `SELECT n, id, ifnull(full_content, content) AS html FROM articles
        WHERE n > ? AND n NOT IN (SELECT id FROM articles_fts_docsize) ORDER BY n LIMIT 50`,
      [last],
    )
    if (articles.length === 0) return
    last = articles.at(-1)?.n ?? last
    await runAll(
      db,
      articles.map(({ id, html }) => indexAgainStatement(id, htmlToText(html))),
    )
  }
}
