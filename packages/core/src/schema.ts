import type { Db } from './db.ts'

/**
 * Feeds and articles are shared between users, so a feed is fetched once however many people read it.
 * Everything personal carries a user_id. On a single device that is always "local".
 */
const migrations: string[][] = [
  [
    `CREATE TABLE feeds (
      id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, fetch_url TEXT NOT NULL, site_url TEXT, title TEXT NOT NULL,
      description TEXT, icon_url TEXT, lang TEXT, etag TEXT, last_modified TEXT,
      fetched_at INTEGER, next_fetch_at INTEGER NOT NULL DEFAULT 0, last_article_at INTEGER,
      failures INTEGER NOT NULL DEFAULT 0, error TEXT)`,
    'CREATE INDEX feeds_due ON feeds (next_fetch_at)',
    `CREATE TABLE articles (
      id TEXT PRIMARY KEY, feed_id TEXT NOT NULL REFERENCES feeds (id) ON DELETE CASCADE, guid TEXT NOT NULL,
      url TEXT, title TEXT NOT NULL, excerpt TEXT NOT NULL, content TEXT NOT NULL, full_content TEXT,
      author TEXT, image_url TEXT, lang TEXT, tags TEXT NOT NULL DEFAULT '[]', words INTEGER NOT NULL DEFAULT 0,
      published_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL, story_id TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '')`,
    'CREATE INDEX articles_by_feed ON articles (feed_id, published_at DESC)',
    'CREATE INDEX articles_by_date ON articles (published_at DESC, id)',
    'CREATE INDEX articles_by_story ON articles (story_id)',
    `CREATE VIRTUAL TABLE articles_fts USING fts5 (title, excerpt, content, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2')`,
    `CREATE TABLE users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT, role TEXT NOT NULL DEFAULT 'member',
      email TEXT, created_at INTEGER NOT NULL)`,
    `CREATE TABLE folders (
      id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id))`,
    `CREATE TABLE subscriptions (
      user_id TEXT NOT NULL, feed_id TEXT NOT NULL REFERENCES feeds (id) ON DELETE CASCADE, folder_id TEXT,
      title TEXT, code TEXT, options TEXT NOT NULL DEFAULT '{}', added_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, feed_id))`,
    'CREATE INDEX subscriptions_by_feed ON subscriptions (feed_id)',
    `CREATE TABLE marks (
      user_id TEXT NOT NULL, article_id TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0,
      bookmarked_at INTEGER, muted INTEGER NOT NULL DEFAULT 0, opened_at INTEGER, seconds INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, article_id))`,
    'CREATE INDEX marks_bookmarked ON marks (user_id, bookmarked_at) WHERE bookmarked_at IS NOT NULL',
    'CREATE INDEX marks_changed ON marks (user_id, updated_at)',
    `CREATE TABLE settings (
      user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key))`,
    `CREATE TABLE rules (
      id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, spec TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id))`,
    `CREATE TABLE notices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      article_id TEXT, rule_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    'CREATE INDEX notices_by_user ON notices (user_id, created_at DESC)',
  ],
]

export async function migrate(db: Db): Promise<void> {
  await db.run('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const [row] = await db.all<{ version: number | null }>('SELECT max(version) AS version FROM schema_version')
  const current = row?.version ?? 0
  for (const [index, statements] of migrations.entries()) {
    const version = index + 1
    if (version <= current) continue
    await db.batch([
      ...statements.map((sql) => ({ sql })),
      { sql: 'INSERT INTO schema_version (version) VALUES (?)', params: [version] },
    ])
  }
}
