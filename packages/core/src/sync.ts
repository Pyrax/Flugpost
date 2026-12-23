import { z } from 'zod'
import { chunk, type Db, type Statement } from './db.ts'
import { feedId } from './feed/parse.ts'

/**
 * A snapshot is everything personal: no fetched articles except bookmarked ones, and never a password or API key.
 * Backups, folder sync, Google Drive and the server all exchange snapshots. Merging is "latest change wins" for each
 * entry, so the order in which devices sync does not matter.
 */
const stamp = z.number().int().nonnegative()
export const snapshotSchema = z.object({
  format: z.literal('flugpost'),
  version: z.literal(1),
  savedAt: stamp,
  folders: z.array(z.object({ id: z.string(), name: z.string(), position: z.number(), updatedAt: stamp, deleted: z.boolean() })),
  feeds: z.array(
    z.object({
      url: z.url({ protocol: /^https?$/ }),
      siteUrl: z.string().nullish(),
      feedTitle: z.string(),
      folderId: z.string().nullable(),
      title: z.string().nullable(),
      code: z.string().nullable(),
      options: z.record(z.string(), z.unknown()),
      addedAt: stamp,
      updatedAt: stamp,
      deleted: z.boolean(),
    }),
  ),
  settings: z.array(z.object({ key: z.string(), value: z.unknown(), updatedAt: stamp })),
  rules: z.array(
    z.object({
      id: z.string(), kind: z.enum(['mute', 'alert']), name: z.string(), spec: z.unknown(), enabled: z.boolean(),
      updatedAt: stamp, deleted: z.boolean(),
    }),
  ),
  /** article id, read, bookmarked at, opened at, seconds read, changed at */
  marks: z.array(z.tuple([z.string(), z.union([z.literal(0), z.literal(1)]), stamp.nullable(), stamp.nullable(), stamp, stamp])),
  bookmarks: z.array(
    z.object({
      id: z.string(), feedUrl: z.string(), guid: z.string(), url: z.string().nullable(), title: z.string(), excerpt: z.string(),
      content: z.string(), author: z.string().nullable(), imageUrl: z.string().nullable(), words: z.number(), publishedAt: stamp,
    }),
  ),
})
export type Snapshot = z.infer<typeof snapshotSchema>

/** Kept on the device: secrets, and times that only make sense here. */
const isPrivate = (key: string) => key.startsWith('secret:') || key.startsWith('device:') || key === 'news-sent'

export async function takeSnapshot(db: Db, userId: string, now: number, days = 120): Promise<Snapshot> {
  const [folders, feeds, settings, rules, states, bookmarks] = await Promise.all([
    db.all<any>('SELECT * FROM folders WHERE user_id = ?', [userId]),
    db.all<any>(
      `SELECT s.*, f.url, f.site_url, f.title AS feed_title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ?`,
      [userId],
    ),
    db.all<any>('SELECT * FROM settings WHERE user_id = ?', [userId]),
    db.all<any>('SELECT * FROM rules WHERE user_id = ?', [userId]),
    db.all<any>(
      'SELECT * FROM marks WHERE user_id = ? AND muted = 0 AND (updated_at > ? OR bookmarked_at IS NOT NULL)',
      [userId, now - days * 86_400_000],
    ),
    db.all<any>(
      `SELECT a.*, f.url AS feed_url FROM marks m JOIN articles a ON a.id = m.article_id JOIN feeds f ON f.id = a.feed_id
        WHERE m.user_id = ? AND m.bookmarked_at IS NOT NULL`,
      [userId],
    ),
  ])
  return {
    format: 'flugpost',
    version: 1,
    savedAt: now,
    folders: folders.map((row) => ({
      id: row.id, name: row.name, position: row.position, updatedAt: row.updated_at, deleted: row.deleted === 1,
    })),
    feeds: feeds.map((row) => ({
      url: row.url, siteUrl: row.site_url, feedTitle: row.feed_title, folderId: row.folder_id, title: row.title, code: row.code,
      options: JSON.parse(row.options), addedAt: row.added_at, updatedAt: row.updated_at, deleted: row.deleted === 1,
    })),
    settings: settings
      .filter((row) => !isPrivate(row.key))
      .map((row) => ({ key: row.key, value: JSON.parse(row.value), updatedAt: row.updated_at })),
    rules: rules.map((row) => ({
      id: row.id, kind: row.kind, name: row.name, spec: JSON.parse(row.spec), enabled: row.enabled === 1,
      updatedAt: row.updated_at, deleted: row.deleted === 1,
    })),
    marks: states.map((row) => [row.article_id, row.read, row.bookmarked_at, row.opened_at, row.seconds, row.updated_at]),
    bookmarks: bookmarks.map((row) => ({
      id: row.id, feedUrl: row.feed_url, guid: row.guid, url: row.url, title: row.title, excerpt: row.excerpt,
      content: row.full_content ?? row.content, author: row.author, imageUrl: row.image_url, words: row.words,
      publishedAt: row.published_at,
    })),
  }
}

export async function mergeSnapshot(db: Db, userId: string, snapshot: Snapshot): Promise<void> {
  const statements: Statement[] = []
  const add = (sql: string, params: Statement['params']) => statements.push({ sql, params })
  for (const folder of snapshot.folders) {
    add(
      `INSERT INTO folders (id, user_id, name, position, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, position = excluded.position,
        updated_at = excluded.updated_at, deleted = excluded.deleted WHERE excluded.updated_at > folders.updated_at`,
      [folder.id, userId, folder.name, folder.position, folder.updatedAt, Number(folder.deleted)],
    )
  }
  for (const feed of snapshot.feeds) {
    const id = feedId(feed.url)
    add('INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) VALUES (?, ?, ?, ?, ?)', [
      id, feed.url, feed.url, feed.siteUrl ?? null, feed.feedTitle,
    ])
    add(
      `INSERT INTO subscriptions (user_id, feed_id, folder_id, title, code, options, added_at, updated_at, deleted)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, feed_id) DO UPDATE SET folder_id = excluded.folder_id,
        title = excluded.title, code = excluded.code, options = excluded.options, updated_at = excluded.updated_at,
        deleted = excluded.deleted WHERE excluded.updated_at > subscriptions.updated_at`,
      [
        userId, id, feed.folderId, feed.title, feed.code, JSON.stringify(feed.options), feed.addedAt, feed.updatedAt,
        Number(feed.deleted),
      ],
    )
  }
  for (const setting of snapshot.settings) {
    if (isPrivate(setting.key)) continue
    add(
      `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE
        SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at`,
      [userId, setting.key, JSON.stringify(setting.value), setting.updatedAt],
    )
  }
  for (const rule of snapshot.rules) {
    add(
      `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, name = excluded.name, spec = excluded.spec,
        enabled = excluded.enabled, updated_at = excluded.updated_at, deleted = excluded.deleted
        WHERE excluded.updated_at > rules.updated_at`,
      [rule.id, userId, rule.kind, rule.name, JSON.stringify(rule.spec), Number(rule.enabled), rule.updatedAt, Number(rule.deleted)],
    )
  }
  for (const [articleId, read, bookmarkedAt, openedAt, seconds, updatedAt] of snapshot.marks) {
    add(
      `INSERT INTO marks (user_id, article_id, read, bookmarked_at, opened_at, seconds, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, article_id) DO UPDATE SET read = excluded.read, bookmarked_at = excluded.bookmarked_at,
        opened_at = coalesce(marks.opened_at, excluded.opened_at), seconds = max(marks.seconds, excluded.seconds),
        updated_at = excluded.updated_at WHERE excluded.updated_at > marks.updated_at`,
      [userId, articleId, read, bookmarkedAt, openedAt, seconds, updatedAt],
    )
  }
  for (const saved of snapshot.bookmarks) {
    add(
      `INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, excerpt, content, author, image_url, words, published_at,
        fetched_at, story_id) SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM feeds WHERE id = ?`,
      [
        saved.id, saved.guid, saved.url, saved.title, saved.excerpt, saved.content, saved.author, saved.imageUrl, saved.words,
        saved.publishedAt, snapshot.savedAt, saved.id, feedId(saved.feedUrl),
      ],
    )
  }
  for (const part of chunk(statements, 60)) await db.batch(part)
}
