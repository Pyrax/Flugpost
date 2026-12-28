import { countingStep } from './counts.ts'
import type { Db } from './db.ts'

/** A change always gets a later time than the one before, also when the clock was wrong. */
const forwardTrigger = (table: string, name: string) =>
  `CREATE TRIGGER ${table}_${name}_forward AFTER UPDATE OF ${name}_changed_at ON ${table}
      WHEN NEW.${name}_changed_at < OLD.${name}_changed_at
    BEGIN UPDATE ${table} SET ${name}_changed_at = OLD.${name}_changed_at + 1 WHERE rowid = NEW.rowid; END`

const indexNote = `INSERT INTO notes_fts (user_id, article_id, note)
  SELECT NEW.user_id, NEW.article_id, NEW.note WHERE NEW.note IS NOT NULL;`
const forgetNote = `DELETE FROM notes_fts WHERE OLD.note IS NOT NULL AND article_id = OLD.article_id
  AND user_id = OLD.user_id;`

/**
 * Feeds and articles are shared between users, so a feed is fetched once however many people read it.
 * Everything personal carries a user_id. On a single device that is always "local".
 */
export const migrations: string[][] = [
  [
    `CREATE TABLE feeds (
      id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, fetch_url TEXT NOT NULL, site_url TEXT, title TEXT NOT NULL,
      description TEXT, icon_url TEXT, lang TEXT, etag TEXT, last_modified TEXT,
      fetched_at INTEGER, next_fetch_at INTEGER NOT NULL DEFAULT 0, last_article_at INTEGER,
      failures INTEGER NOT NULL DEFAULT 0, error TEXT)`,
    'CREATE INDEX feeds_due ON feeds (next_fetch_at)',
    `CREATE TABLE articles (
      n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, feed_id TEXT NOT NULL REFERENCES feeds (id) ON DELETE CASCADE, guid TEXT NOT NULL,
      url TEXT, title TEXT NOT NULL, excerpt TEXT NOT NULL, content TEXT NOT NULL, full_content TEXT,
      author TEXT, image_url TEXT, lang TEXT, tags TEXT NOT NULL DEFAULT '[]', words INTEGER NOT NULL DEFAULT 0,
      published_at INTEGER NOT NULL, fetched_at INTEGER NOT NULL, story_id TEXT NOT NULL, terms TEXT NOT NULL DEFAULT '',
      image_small INTEGER NOT NULL DEFAULT 0, looked_up INTEGER NOT NULL DEFAULT 0)`,
    'CREATE INDEX articles_by_feed ON articles (feed_id, published_at DESC)',
    'CREATE INDEX articles_by_date ON articles (published_at DESC, id)',
    'CREATE INDEX articles_by_story ON articles (story_id)',
    `CREATE VIRTUAL TABLE articles_fts USING fts5 (title, excerpt, content, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 2')`,
    `CREATE TABLE users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT, role TEXT NOT NULL DEFAULT 'member',
      email TEXT, created_at INTEGER NOT NULL)`,
    `CREATE TABLE folders (
      id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
      options TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, id))`,
    `CREATE TABLE subscriptions (
      user_id TEXT NOT NULL, feed_id TEXT NOT NULL REFERENCES feeds (id) ON DELETE CASCADE, folder_id TEXT,
      title TEXT, options TEXT NOT NULL DEFAULT '{}', group_id TEXT, added_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, feed_id))`,
    'CREATE INDEX subscriptions_by_feed ON subscriptions (feed_id)',
    `CREATE TABLE marks (
      user_id TEXT NOT NULL, article_id TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0,
      bookmarked_at INTEGER, muted INTEGER NOT NULL DEFAULT 0, opened_at INTEGER, seconds INTEGER NOT NULL DEFAULT 0,
      note TEXT, saved_at INTEGER, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, article_id))`,
    'CREATE INDEX marks_bookmarked ON marks (user_id, bookmarked_at) WHERE bookmarked_at IS NOT NULL',
    // When the bookmark or note last changed. Reading does not count, so files and connections stay quiet.
    'CREATE INDEX marks_saved ON marks (user_id, saved_at) WHERE saved_at IS NOT NULL',
    'CREATE INDEX marks_changed ON marks (user_id, updated_at)',
    `CREATE TABLE settings (
      user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, key))`,
    `CREATE TABLE rules (
      id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, spec TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id))`,
    `CREATE TABLE notices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
      article_id TEXT, summary_id TEXT, rule_id TEXT, status TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    'CREATE INDEX notices_by_user ON notices (user_id, created_at DESC)',
    // What went to which folder or connection. "version" is the time of the change that was sent last.
    // After a failure, "retry_at" says when to try again.
    `CREATE TABLE deliveries (
      user_id TEXT NOT NULL, target TEXT NOT NULL, item_id TEXT NOT NULL, version INTEGER, sent_at INTEGER, tries INTEGER NOT NULL DEFAULT 0,
      retry_at INTEGER, error TEXT, path TEXT, hash TEXT, PRIMARY KEY (user_id, target, item_id))`,
    `CREATE TABLE ai_texts (
      user_id TEXT NOT NULL, article_id TEXT NOT NULL, title TEXT, excerpt TEXT, reason TEXT, model TEXT NOT NULL,
      prompt TEXT NOT NULL, content TEXT, content_model TEXT, content_prompt TEXT, hidden INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, PRIMARY KEY (user_id, article_id))`,
    `CREATE TABLE ai_usage (
      user_id TEXT NOT NULL, month TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0,
      shared INTEGER NOT NULL DEFAULT 0, input INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
      cost REAL NOT NULL DEFAULT 0, PRIMARY KEY (user_id, month, model, purpose, shared))`,
    `CREATE TABLE summaries (
      id TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, topic TEXT, title TEXT NOT NULL, content TEXT NOT NULL,
      sources TEXT NOT NULL, model TEXT, prompt TEXT, articles INTEGER NOT NULL, starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL, created_at INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id))`,
    'CREATE INDEX summaries_by_date ON summaries (user_id, created_at DESC)',
    `CREATE TABLE chats (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, article_id TEXT, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE chat_messages (
      id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE, role TEXT NOT NULL,
      content TEXT NOT NULL, created_at INTEGER NOT NULL)`,
    'CREATE INDEX chat_messages_by_chat ON chat_messages (chat_id, created_at)',
    `CREATE TABLE sessions (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, kind TEXT NOT NULL,
      name TEXT NOT NULL, used_at INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER)`,
    'CREATE INDEX sessions_by_user ON sessions (user_id, kind)',
    'CREATE TABLE groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL)',
    `CREATE TABLE group_members (
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, PRIMARY KEY (group_id, user_id))`,
    `CREATE TABLE group_feeds (
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      feed_id TEXT NOT NULL REFERENCES feeds (id) ON DELETE CASCADE, PRIMARY KEY (group_id, feed_id))`,
  ],
  [
    // Read articles that were removed while their feed may still list them.
    'CREATE TABLE gone (id TEXT PRIMARY KEY, published_at INTEGER NOT NULL)',
    // A folder that a group brought keeps up with the group, also when it gets another name.
    'ALTER TABLE folders ADD COLUMN group_id TEXT',
    // Written by the AI that the administrator shares, so that others with the same wishes can have it for free.
    'ALTER TABLE ai_texts ADD COLUMN shared INTEGER NOT NULL DEFAULT 0',
    'CREATE INDEX ai_texts_shared ON ai_texts (article_id) WHERE shared = 1',
    // Cleaning up asks for each article whether anyone kept it.
    'CREATE INDEX marks_by_article ON marks (article_id)',
    // With the feed inside, a long list is found without opening every article on the way.
    'DROP INDEX articles_by_date',
    'CREATE INDEX articles_by_date ON articles (published_at DESC, id, feed_id)',
    'UPDATE marks SET muted = 0 WHERE bookmarked_at IS NOT NULL OR note IS NOT NULL',
  ],
  // 1: the feed changed the article after its whole text was loaded. 2: it only gave it a new date, so the website may
  // have changed it.
  ['ALTER TABLE articles ADD COLUMN full_outdated INTEGER NOT NULL DEFAULT 0'],
  // How long the article on the website is, as far as the website says so.
  ['ALTER TABLE articles ADD COLUMN whole_words INTEGER'],
  // The latest change wins on all devices. So a change here is later than the one before, even when that one came from
  // a device whose clock is ahead.
  Object.entries({
    folders: 'updated_at',
    subscriptions: 'updated_at',
    settings: 'updated_at',
    rules: 'updated_at',
    marks: 'updated_at',
    summaries: 'created_at',
  }).map(
    ([
      table,
      time,
    ]) => `CREATE TRIGGER ${table}_forward AFTER UPDATE OF ${time} ON ${table} WHEN NEW.${time} < OLD.${time}
      BEGIN UPDATE ${table} SET ${time} = OLD.${time} + 1 WHERE rowid = NEW.rowid; END`,
  ),
  // When the bookmark and the note last changed. Whoever only reads the article on another device must not undo them.
  [['bookmark_changed_at', 'bookmarked_at'] as const, ['note_changed_at', 'note'] as const].flatMap(
    ([time, column]) => [
      `ALTER TABLE marks ADD COLUMN ${time} INTEGER NOT NULL DEFAULT 0`,
      `UPDATE marks SET ${time} = updated_at WHERE ${column} IS NOT NULL`,
      `CREATE TRIGGER marks_${time}_forward AFTER UPDATE OF ${time} ON marks WHEN NEW.${time} < OLD.${time}
      BEGIN UPDATE marks SET ${time} = OLD.${time} + 1 WHERE rowid = NEW.rowid; END`,
    ],
  ),
  // A row for each value of a group of settings, so that two devices can change different ones. Some can be there
  // already, from a device that was updated earlier.
  [
    `INSERT INTO settings (user_id, key, value, updated_at)
      SELECT s.user_id, s.key || '.' || j.key, s.value -> j.fullkey, s.updated_at FROM settings s, json_each(s.value) j
      WHERE s.key IN ('list', 'notifications', 'ai', 'digests', 'markdown') ON CONFLICT (user_id, key) DO UPDATE
      SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at`,
    "DELETE FROM settings WHERE key IN ('list', 'notifications', 'ai', 'digests', 'markdown')",
  ],
  // When the folder, the name and the options of a feed last changed, each on its own, see `addedTime` for the rest.
  [
    ['folder', 'folder_id'] as const,
    ['title', 'title'] as const,
    ['options', 'options'] as const,
  ].flatMap(([name, column]) => [
    `ALTER TABLE subscriptions ADD COLUMN ${name}_changed_at INTEGER NOT NULL DEFAULT 0`,
    `UPDATE subscriptions SET ${name}_changed_at =
        CASE WHEN updated_at < added_at + 1000 THEN (4000000000000 - added_at) / 10 ELSE updated_at END
        WHERE ifnull(${column}, '{}') <> '{}'`,
    `CREATE TRIGGER subscriptions_${name}_forward AFTER UPDATE OF ${name}_changed_at ON subscriptions
        WHEN NEW.${name}_changed_at < OLD.${name}_changed_at
      BEGIN UPDATE subscriptions SET ${name}_changed_at = OLD.${name}_changed_at + 1 WHERE rowid = NEW.rowid; END`,
  ]),
  [
    // The website was asked, and has no more of this article than the feed.
    'ALTER TABLE articles ADD COLUMN is_whole INTEGER NOT NULL DEFAULT 0',
    // This many articles in a row turned out to be whole already.
    'ALTER TABLE feeds ADD COLUMN without_more INTEGER NOT NULL DEFAULT 0',
  ],
  // Unread articles are counted after every change. With all of it inside, no article and no mark is opened for that.
  [
    'DROP INDEX articles_by_feed',
    'CREATE INDEX articles_by_feed ON articles (feed_id, published_at DESC, n, id, fetched_at)',
    'CREATE INDEX marks_state ON marks (user_id, article_id, read, muted)',
  ],
  // Fingerprint of the file that the last visit brought, and the minutes until the next one that the file asks for.
  ['ALTER TABLE feeds ADD COLUMN print TEXT', 'ALTER TABLE feeds ADD COLUMN ttl INTEGER'],
  [
    // Which emails a feed is made of, see mail/choice.ts. Only feeds from a mailbox have it.
    'ALTER TABLE feeds ADD COLUMN mail TEXT',
    // For a message that names emails: the feeds they come from, and what it says to AI and services in place of its body.
    'ALTER TABLE notices ADD COLUMN mails TEXT',
    'ALTER TABLE notices ADD COLUMN outside TEXT',
  ],
  // The articles whose page is still to be asked for a picture or a teaser. Without it, every minute would go through
  // all articles of two days, which is most of what a day may read on Cloudflare. The condition is that of `fillGaps`.
  [
    `CREATE INDEX articles_with_gaps ON articles (published_at)
      WHERE looked_up = 0 AND (image_url IS NULL OR image_small = 1 OR excerpt = '')`,
  ],
  // AI had only what the feed sent when it wrote the content. The website may have more by now.
  ['ALTER TABLE ai_texts ADD COLUMN content_is_start INTEGER NOT NULL DEFAULT 0'],
  [
    // Older texts of articles that were edited. Without a user, a feed or website brought it here. Else it came from
    // another device of this person, and has no text when the same one is here without a user. `back_at` is when the
    // text came back after another one.
    `CREATE TABLE versions (
      article_id TEXT NOT NULL, user_id TEXT NOT NULL, print TEXT NOT NULL, at INTEGER NOT NULL, back_at INTEGER,
      title TEXT, content TEXT, full_content TEXT, PRIMARY KEY (article_id, user_id, print))`,
    'CREATE INDEX versions_by_user ON versions (user_id, at, article_id)',
    // When the text that is here now replaced another one, and when the whole text was loaded.
    'ALTER TABLE articles ADD COLUMN edited_at INTEGER',
    'ALTER TABLE articles ADD COLUMN full_at INTEGER',
    // The same for one person, as soon as another device of theirs knows more about it, and since when the text is
    // known that is here. That is earlier when the other device has a newer one.
    'ALTER TABLE marks ADD COLUMN edited_at INTEGER',
    'ALTER TABLE marks ADD COLUMN here_at INTEGER',
    // Since when the text is known that this person has read here last, and the one that they had read before it.
    'ALTER TABLE marks ADD COLUMN text_at INTEGER',
    'ALTER TABLE marks ADD COLUMN known_at INTEGER',
    'CREATE INDEX articles_edited ON articles (edited_at) WHERE edited_at IS NOT NULL',
  ],
  [
    // Every visit plans the next one, and an index would make that two changes. There are only some hundred feeds.
    'DROP INDEX feeds_due',
    // The hub that tells this server about news, and its name for the feed, see feed/hub.ts.
    'ALTER TABLE feeds ADD COLUMN hub TEXT',
    'ALTER TABLE feeds ADD COLUMN hub_topic TEXT',
    // When the hub was asked, how often in vain since its last yes, and until when it promised to tell.
    'ALTER TABLE feeds ADD COLUMN hub_asked_at INTEGER',
    'ALTER TABLE feeds ADD COLUMN hub_tries INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE feeds ADD COLUMN hub_until INTEGER',
    // When it last told something, and when a visit last found something new.
    'ALTER TABLE feeds ADD COLUMN told_at INTEGER',
    'ALTER TABLE feeds ADD COLUMN found_at INTEGER',
    // Until when nobody but a person should ask for it: the website wants that, or something failed.
    'ALTER TABLE feeds ADD COLUMN rest_until INTEGER',
  ],
  // Most rounds of syncing only ask for what changed lately. These find it without going through all that was ever
  // read or written by an AI.
  [
    `CREATE INDEX marks_kept ON marks (user_id, max(bookmark_changed_at, note_changed_at, ifnull(saved_at, 0)))
      WHERE bookmarked_at IS NOT NULL OR note IS NOT NULL OR bookmark_changed_at > 0 OR note_changed_at > 0`,
    'CREATE INDEX ai_texts_by_date ON ai_texts (user_id, created_at DESC)',
  ],
  // The number of unread articles is kept instead of counted.
  countingStep,
  // An open app asks after every round of new articles how many there are since the last visit.
  ['CREATE INDEX articles_by_arrival ON articles (fetched_at, feed_id, published_at, id)'],
  // The articles without a date that the last visit found. One that was cleaned up since is not new while it is still
  // in the file.
  [
    'ALTER TABLE feeds ADD COLUMN listed TEXT',
    // They count from when they came. Until now, such a feed seemed to have none.
    `UPDATE feeds SET last_article_at = (SELECT max(published_at) FROM articles WHERE feed_id = feeds.id)
      WHERE last_article_at IS NULL`,
  ],
  // When the name, the place and the options of a folder last changed, each on its own, as for feeds. A new order of all
  // folders must not undo the name of one, or bring back one that is gone.
  ['name', 'position', 'options'].flatMap((column) => [
    `ALTER TABLE folders ADD COLUMN ${column}_changed_at INTEGER NOT NULL DEFAULT 0`,
    `UPDATE folders SET ${column}_changed_at = updated_at`,
    forwardTrigger('folders', column),
  ]),
  // The same for whether a feed was set aside, which was one of its options and came with the time of all of them.
  [
    'ALTER TABLE subscriptions ADD COLUMN aside INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE subscriptions ADD COLUMN aside_changed_at INTEGER NOT NULL DEFAULT 0',
    `UPDATE subscriptions SET aside = 1, aside_changed_at = options_changed_at, options = json_remove(options, '$.aside')
      WHERE options ->> 'aside'`,
    forwardTrigger('subscriptions', 'aside'),
  ],
  // When this device saw a feed for the first time. What was in it by then is its past and no news.
  ['ALTER TABLE feeds ADD COLUMN first_at INTEGER'],
  // Rules about emails no longer leave the device, see mail/rules.ts. The next round sends everything anew, so that they
  // are gone from the shared storage as well.
  [
    `UPDATE settings SET value = json_remove(value, '$.told') WHERE key = 'device:sync'
      AND EXISTS (SELECT 1 FROM rules r WHERE r.user_id = settings.user_id AND r.spec LIKE '%"mail-%')`,
  ],
  // Where people discuss an article, when that is another page. Here the texts from Hacker News and Lobsters know it.
  [
    'ALTER TABLE articles ADD COLUMN discussion TEXT',
    // A text may also link to older discussions. The right address begins like the id of the article.
    `UPDATE articles SET discussion = substr(content, instr(content, '"' || guid) + 1,
        instr(substr(content, instr(content, '"' || guid) + 1), '"') - 1)
      WHERE feed_id IN (SELECT id FROM feeds WHERE url LIKE '%//hnrss.org/%' OR url LIKE '%//lobste.rs/%')
      AND (guid LIKE 'https://news.ycombinator.com/item?id=%' OR guid LIKE 'https://lobste.rs/s/%')
      AND url NOT LIKE guid || '%' AND instr(content, '"' || guid) > 0`,
    // The feed of Hacker News itself has no ids, and nothing but this link.
    `UPDATE articles SET discussion = substr(content, 10, instr(content, '">') - 10)
      WHERE feed_id IN (SELECT id FROM feeds WHERE url LIKE '%//news.ycombinator.com/%')
      AND content LIKE '<a href="https://news.ycombinator.com/item?id=%">Comments</a>'
      AND url NOT LIKE 'https://news.ycombinator.com/item?id=%'`,
  ],
  // Which texts a note has replaced, as JSON, so that two devices can tell whether they knew of each other, see notes.ts.
  ['ALTER TABLE marks ADD COLUMN note_past TEXT'],
  // The search finds notes by their words. They are few, so the index has them as well.
  [
    `CREATE VIRTUAL TABLE notes_fts USING fts5 (user_id UNINDEXED, article_id UNINDEXED, note,
      tokenize='unicode61 remove_diacritics 2')`,
    `INSERT INTO notes_fts (user_id, article_id, note) SELECT user_id, article_id, note FROM marks WHERE note IS NOT NULL`,
    `CREATE TRIGGER notes_added AFTER INSERT ON marks WHEN NEW.note IS NOT NULL BEGIN ${indexNote} END`,
    `CREATE TRIGGER notes_changed AFTER UPDATE OF user_id, article_id, note ON marks WHEN NEW.note IS NOT OLD.note
      OR NEW.article_id <> OLD.article_id OR NEW.user_id <> OLD.user_id BEGIN ${forgetNote} ${indexNote} END`,
    `CREATE TRIGGER notes_removed AFTER DELETE ON marks WHEN OLD.note IS NOT NULL BEGIN ${forgetNote} END`,
  ],
  // When a feed was removed before someone followed it again. So a device that was offline learns that it was gone.
  ['ALTER TABLE subscriptions ADD COLUMN removed_at INTEGER NOT NULL DEFAULT 0'],
  // When a whole text of the article came here that other devices may not have, see `passOn` in versions.ts.
  [
    'ALTER TABLE marks ADD COLUMN whole_at INTEGER',
    'CREATE INDEX marks_whole ON marks (user_id, whole_at) WHERE whole_at IS NOT NULL',
  ],
  // The AI of another device wrote the title, and no alert has looked at it here so far, see `alertAboutTitles`.
  [
    'ALTER TABLE ai_texts ADD COLUMN unheard INTEGER NOT NULL DEFAULT 0',
    'CREATE INDEX ai_texts_unheard ON ai_texts (user_id, created_at) WHERE unheard = 1',
  ],
  // Whether someone wants the original title of an article and when they chose that, see originals.ts. Until now, only
  // the text by the AI knew it, on this device alone.
  [
    'ALTER TABLE marks ADD COLUMN original INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE marks ADD COLUMN original_changed_at INTEGER NOT NULL DEFAULT 0',
    `INSERT INTO marks (user_id, article_id, updated_at, original, original_changed_at)
      SELECT user_id, article_id, 0, 1, created_at + 1 FROM ai_texts WHERE hidden = 1
      ON CONFLICT (user_id, article_id) DO UPDATE SET original = 1, original_changed_at = excluded.original_changed_at`,
    'CREATE INDEX marks_original ON marks (user_id, original_changed_at) WHERE original_changed_at > 0',
    forwardTrigger('marks', 'original'),
    ...Object.entries({ added: 'INSERT', chosen: 'UPDATE OF original' }).map(
      ([
        name,
        event,
      ]) => `CREATE TRIGGER marks_original_${name} AFTER ${event} ON marks WHEN NEW.original_changed_at > 0
      BEGIN UPDATE ai_texts SET hidden = NEW.original
        WHERE user_id = NEW.user_id AND article_id = NEW.article_id AND hidden <> NEW.original; END`,
    ),
    `CREATE TRIGGER ai_texts_original AFTER INSERT ON ai_texts WHEN NEW.hidden = 0
      BEGIN UPDATE ai_texts SET hidden = 1 WHERE rowid = NEW.rowid AND EXISTS (SELECT 1 FROM marks m
        WHERE m.user_id = NEW.user_id AND m.article_id = NEW.article_id AND m.original = 1); END`,
  ],
  // The pictures that came inside of an email, by their numbers in its text, see mail/pictures.ts. They go with it.
  [
    `CREATE TABLE mail_pictures (article_id TEXT NOT NULL, number INTEGER NOT NULL, src TEXT NOT NULL,
      PRIMARY KEY (article_id, number))`,
    `CREATE TRIGGER mail_pictures_gone AFTER DELETE ON articles WHEN old.id LIKE 'mail-%' BEGIN
      DELETE FROM mail_pictures WHERE article_id = old.id; END`,
  ],
  // Everybody began with Altitude until Airship took its place. Whoever never chose keeps what they know. The time says
  // that nobody chose it, so what another device brings wins.
  [
    `INSERT INTO settings (user_id, key, value, updated_at) SELECT DISTINCT user_id, 'theme', '"altitude"', 0 FROM settings
      WHERE true ON CONFLICT DO NOTHING`,
  ],
  // Whole articles for a browser that may not load them itself, see newsfiles/names.ts.
  [
    // Since when a whole text is one from after the last edit, as the device says that has noticed it first.
    'ALTER TABLE articles ADD COLUMN outdated_at INTEGER',
    // What the indexes of all devices say, joined to one. "at" is when the text was loaded. Without a "print", the
    // website had no more than the feed. "done" says that this browser needs it no more. A row without an article says
    // that the file was read.
    `CREATE TABLE shared_texts (user_id TEXT NOT NULL, article_id TEXT NOT NULL, file TEXT NOT NULL, at INTEGER NOT NULL,
      print TEXT NOT NULL, words INTEGER NOT NULL, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, article_id, file))`,
    // Which websites were asked for the rest of an article before anyone opened it, when, and how often in a row that
    // went wrong.
    `CREATE TABLE loaded_ahead (article_id TEXT PRIMARY KEY, feed_id TEXT NOT NULL, at INTEGER NOT NULL,
      failed INTEGER NOT NULL)`,
    // Both are asked several times an hour, and going through all articles for it takes a phone seconds.
    `CREATE INDEX articles_whole ON articles (full_at, full_outdated, feed_id, fetched_at, published_at, words, n, id)
      WHERE full_at IS NOT NULL`,
    `CREATE INDEX articles_in_part ON articles (is_whole, fetched_at, feed_id, n, id)
      WHERE full_content IS NULL AND url IS NOT NULL AND (words < 120 OR is_whole = 1)`,
  ],
]

async function versionOf(db: Db): Promise<number> {
  const [row] = await db.all<{ version: number | null }>(
    'SELECT max(version) AS version FROM schema_version',
  )
  return row?.version ?? 0
}

/**
 * Says whether the database was empty. `most` leaves the steps after it out, for one that takes in a database of an
 * earlier version, see rescue.ts.
 */
export async function migrate(db: Db, most = migrations.length): Promise<boolean> {
  // Where nothing more can be stored, even a table that is there may not be created, and people can still read.
  const current = await versionOf(db).catch(async () => {
    await db.run('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
    return versionOf(db)
  })
  for (const [index, statements] of migrations.entries()) {
    const version = index + 1
    if (version <= current || version > most) continue
    try {
      await db.batch([
        ...statements.map((sql) => ({ sql })),
        { sql: 'INSERT INTO schema_version (version) VALUES (?)', params: [version] },
      ])
    } catch (error) {
      // After an update, the app and its page in the background can both begin with this, and one of them is first.
      if ((await versionOf(db)) < version) throw error
    }
  }
  return current === 0
}
