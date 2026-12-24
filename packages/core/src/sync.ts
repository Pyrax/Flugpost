import { z } from 'zod'
import { htmlToText } from './content/text.ts'
import { teaserWords, textOf } from './content/whole.ts'
import type { Context } from './context.ts'
import { chunk, type Db, marks, type Statement } from './db.ts'
import { feedId } from './feed/parse.ts'
import { copyId, realId } from './id.ts'
import { pluginsKey } from './plugins.ts'
import { ruleSpec } from './rules.ts'
import { indexStatement } from './search.ts'
import { isRecord, settingsShape } from './settings.ts'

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
  folders: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      position: z.number(),
      options: z.record(z.string(), z.unknown()),
      updatedAt: stamp,
      deleted: z.boolean(),
    }),
  ),
  feeds: z.array(
    z.object({
      url: z.url({ protocol: /^https?$/ }),
      siteUrl: z.string().nullish(),
      feedTitle: z.string(),
      folderId: z.string().nullable(),
      title: z.string().nullable(),
      options: z.record(z.string(), z.unknown()),
      addedAt: stamp,
      updatedAt: stamp,
      deleted: z.boolean(),
    }),
  ),
  settings: z.array(z.object({ key: z.string(), value: z.unknown(), updatedAt: stamp })),
  rules: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['mute', 'alert', 'save']),
      name: z.string(),
      spec: z.unknown(),
      enabled: z.boolean(),
      updatedAt: stamp,
      deleted: z.boolean(),
    }),
  ),
  /**
   * article id, read, bookmarked at, opened at, seconds read, reading changed at, note, bookmark changed at, note
   * changed at. Backups from the first days end with the note.
   */
  marks: z.array(
    z.tuple([
      z.string(),
      z.union([z.literal(0), z.literal(1)]),
      stamp.nullable(),
      stamp.nullable(),
      stamp,
      stamp,
      z.string().nullable(),
      stamp.optional(),
      stamp.optional(),
    ]),
  ),
  bookmarks: z.array(
    z.object({
      id: z.string(),
      feedUrl: z.string(),
      guid: z.string(),
      url: z.string().nullable(),
      title: z.string(),
      excerpt: z.string(),
      content: z.string(),
      author: z.string().nullable(),
      imageUrl: z.string().nullable(),
      words: z.number(),
      publishedAt: stamp,
    }),
  ),
  /** What an AI wrote, so that a phone shows the work of a computer or server. */
  aiTexts: z.array(
    z.object({
      id: z.string(),
      title: z.string().nullable(),
      excerpt: z.string().nullable(),
      reason: z.string().nullable(),
      model: z.string(),
      prompt: z.string(),
      content: z.string().nullable(),
      contentModel: z.string().nullable(),
      contentPrompt: z.string().nullable(),
      createdAt: stamp,
    }),
  ),
  summaries: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['visit', 'day', 'week', 'month', 'topic']),
      topic: z.string().nullable(),
      title: z.string(),
      content: z.string(),
      sources: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          outlet: z.string(),
          url: z.string().nullable(),
        }),
      ),
      model: z.string().nullable(),
      prompt: z.string().nullable(),
      articles: z.number(),
      startsAt: stamp,
      endsAt: stamp,
      createdAt: stamp,
      deleted: z.boolean(),
    }),
  ),
})
export type Snapshot = z.infer<typeof snapshotSchema>

/** Kept on the device: secrets, times that only make sense here, and plugins, which are code a person allowed there. */
const isPrivate = (key: string) =>
  key.startsWith('secret:') ||
  key.startsWith('device:') ||
  key.startsWith('plugin:') ||
  key === 'news-sent' ||
  // Of two devices in different places, each would write its own again and again.
  key === 'timeZone' ||
  key === pluginsKey

/** The folder for Markdown files is one of this device. The rest of these settings counts for all. */
function withoutFolder(key: string, value: unknown): unknown {
  if (key !== 'markdown' || !isRecord(value)) return value
  const { folder: _, ...rest } = value
  return rest
}

/** For so long, devices tell each other what was read. */
export const sentDays = 120
/** How long a device can be away and still learns what was removed in the meantime. */
export const traceDays = 730

// biome-ignore lint/suspicious/noExplicitAny: whole rows go straight into the snapshot, whose schema checks them again
type Row = Record<string, any>

export async function takeSnapshot(
  db: Db,
  userId: string,
  now: number,
  days = sentDays,
): Promise<Snapshot> {
  // Whole days, so that an old entry that drops out does not send everything again every few minutes.
  const today = now - (now % 86_400_000)
  const [folders, feeds, settings, rules, states, bookmarks, texts, summaries] = await Promise.all([
    db.all<Row>('SELECT * FROM folders WHERE user_id = ?', [userId]),
    db.all<Row>(
      `SELECT s.*, f.url, f.site_url, f.title AS feed_title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ?`,
      [userId],
    ),
    db.all<Row>('SELECT * FROM settings WHERE user_id = ?', [userId]),
    db.all<Row>('SELECT * FROM rules WHERE user_id = ?', [userId]),
    db.all<Row>(
      `SELECT * FROM marks WHERE user_id = ? AND (updated_at > ? OR bookmarked_at IS NOT NULL OR note IS NOT NULL
        OR bookmark_changed_at > 0 OR note_changed_at > 0)`,
      [userId, today - days * 86_400_000],
    ),
    db.all<Row>(
      `SELECT a.*, f.url AS feed_url FROM marks m JOIN articles a ON a.id = m.article_id JOIN feeds f ON f.id = a.feed_id
        WHERE m.user_id = ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`,
      [userId],
    ),
    db.all<Row>(
      'SELECT * FROM ai_texts WHERE user_id = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1500',
      [userId, today - 14 * 86_400_000],
    ),
    db.all<Row>(
      "SELECT * FROM summaries WHERE user_id = ? AND kind <> 'visit' AND (created_at > ? OR deleted = 1)",
      [userId, today - days * 86_400_000],
    ),
  ])
  return {
    format: 'flugpost',
    version: 1,
    savedAt: now,
    folders: folders.map((row) => ({
      id: row.id,
      name: row.name,
      position: row.position,
      options: JSON.parse(row.options),
      updatedAt: row.updated_at,
      deleted: row.deleted === 1,
    })),
    feeds: feeds.map((row) => ({
      url: row.url,
      siteUrl: row.site_url,
      feedTitle: row.feed_title,
      folderId: row.folder_id,
      title: row.title,
      options: JSON.parse(row.options),
      addedAt: row.added_at,
      updatedAt: row.updated_at,
      deleted: row.deleted === 1,
    })),
    settings: settings
      .filter((row) => !isPrivate(row.key))
      .map((row) => ({
        key: row.key,
        value: withoutFolder(row.key, JSON.parse(row.value)),
        updatedAt: row.updated_at,
      })),
    rules: rules.map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      spec: JSON.parse(row.spec),
      enabled: row.enabled === 1,
      updatedAt: row.updated_at,
      deleted: row.deleted === 1,
    })),
    marks: states.map((row) => [
      realId(row.article_id),
      row.read,
      row.bookmarked_at,
      row.opened_at,
      row.seconds,
      row.updated_at,
      row.note,
      row.bookmark_changed_at,
      row.note_changed_at,
    ]),
    bookmarks: bookmarks.map((row) => ({
      id: realId(row.id),
      feedUrl: row.feed_url.replace(/#only-[^#]*$/, ''),
      guid: row.guid,
      url: row.url,
      title: row.title,
      excerpt: row.excerpt,
      content: textOf({
        content: row.content,
        full: row.full_content,
        isOutdated: row.full_outdated === 1,
        words: row.words,
      }),
      author: row.author,
      imageUrl: row.image_url,
      words: row.words,
      publishedAt: row.published_at,
    })),
    aiTexts: texts.map((row) => ({
      id: realId(row.article_id),
      title: row.title,
      excerpt: row.excerpt,
      reason: row.reason,
      model: row.model,
      prompt: row.prompt,
      content: row.content,
      contentModel: row.content_model,
      contentPrompt: row.content_prompt,
      createdAt: row.created_at,
    })),
    summaries: summaries.map((row) => ({
      id: row.id,
      kind: row.kind,
      topic: row.topic,
      title: row.title,
      content: row.content,
      sources: JSON.parse(row.sources),
      model: row.model,
      prompt: row.prompt,
      articles: row.articles,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      createdAt: row.created_at,
      deleted: row.deleted === 1,
    })),
  }
}

/**
 * Returns false when the snapshot held nothing new, so that open windows are not reloaded for nothing.
 * On a server, `isShared` keeps bookmarks of articles that the server never saw to the person who sent them.
 * `restores` also brings back what was removed after the snapshot, and tells other devices that it is back.
 */
export async function mergeSnapshot(
  { db, userId, now: clock }: Pick<Context, 'db' | 'userId' | 'now'>,
  snapshot: Snapshot,
  { isShared = false, restores = false }: { isShared?: boolean; restores?: boolean } = {},
): Promise<boolean> {
  const before = await newest(db, userId)
  const now = clock()
  const copies = isShared ? await copiesFor(db, userId, snapshot) : new Map<string, string>()
  const idHere = (id: string) => copies.get(id) ?? id
  // The copy of one person has a mark in its id. Nobody gets at those of others by naming them.
  const isForeign = (id: string) => isShared && id.includes('~')
  const statements: Statement[] = []
  const add = (sql: string, params: Statement['params']) => statements.push({ sql, params })
  const isNewer = (table: string) =>
    `excluded.updated_at > ${table}.updated_at${restores ? ` OR (${table}.deleted = 1 AND excluded.deleted = 0)` : ''}`
  const later = (table: string) => `updated_at = max(excluded.updated_at, ${table}.updated_at + 1)`
  for (const folder of snapshot.folders) {
    add(
      `INSERT INTO folders (id, user_id, name, position, options, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET name = excluded.name, position = excluded.position, options = excluded.options,
        ${later('folders')}, deleted = excluded.deleted WHERE ${isNewer('folders')}`,
      [
        folder.id,
        userId,
        folder.name,
        folder.position,
        JSON.stringify(folder.options),
        folder.updatedAt,
        Number(folder.deleted),
      ],
    )
  }
  const removedFolders = new Set(
    restores
      ? (
          await db.all<{ id: string }>('SELECT id FROM folders WHERE user_id = ? AND deleted = 1', [
            userId,
          ])
        ).map(({ id }) => id)
      : [],
  )
  for (const feed of snapshot.feeds) {
    if (feed.url.includes('#only-')) continue
    const id = feedId(feed.url)
    add(
      'INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) VALUES (?, ?, ?, ?, ?)',
      [id, feed.url, feed.url, feed.siteUrl ?? null, feed.feedTitle],
    )
    add(
      `INSERT INTO subscriptions (user_id, feed_id, folder_id, title, options, added_at, updated_at, deleted)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, feed_id) DO UPDATE SET folder_id = excluded.folder_id,
        title = excluded.title, options = excluded.options, ${later('subscriptions')},
        -- A feed that a group assigned stays.
        deleted = CASE WHEN subscriptions.group_id IS NULL THEN excluded.deleted ELSE 0 END
        WHERE ${isNewer('subscriptions')}`,
      [
        userId,
        id,
        feed.folderId,
        feed.title,
        JSON.stringify(feed.options),
        feed.addedAt,
        feed.updatedAt,
        Number(feed.deleted),
      ],
    )
  }
  // A folder that comes back gets its feeds again.
  for (const { url, folderId, deleted } of snapshot.feeds)
    if (folderId && !deleted && removedFolders.has(folderId))
      add(
        `UPDATE subscriptions SET folder_id = ?, updated_at = updated_at + 1
          WHERE user_id = ? AND feed_id = ? AND folder_id IS NULL AND group_id IS NULL`,
        [folderId, userId, feedId(url)],
      )
  const settings = new Map(
    (
      await db.all<{ key: string; value: string; updated_at: number }>(
        'SELECT key, value, updated_at FROM settings WHERE user_id = ?',
        [userId],
      )
    ).map((row) => [row.key, { value: JSON.parse(row.value), updatedAt: row.updated_at }]),
  )
  for (const setting of snapshot.settings) {
    if (isPrivate(setting.key)) continue
    const { value, updatedAt } = joinSetting(setting, settings.get(setting.key))
    add(
      `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE
        SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at`,
      [userId, setting.key, JSON.stringify(value), updatedAt],
    )
  }
  for (const rule of snapshot.rules) {
    const spec = ruleSpec.safeParse(rule.spec)
    if (!spec.success) continue
    add(
      `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, name = excluded.name, spec = excluded.spec,
        enabled = excluded.enabled, ${later('rules')}, deleted = excluded.deleted
        WHERE ${isNewer('rules')}`,
      [
        rule.id,
        userId,
        rule.kind,
        rule.name,
        JSON.stringify(spec.data),
        Number(rule.enabled),
        rule.updatedAt,
        Number(rule.deleted),
      ],
    )
  }
  // What was read, the bookmark and the note each have a time of their own, so that none of them undoes another.
  // From a backup, a bookmark or a note that is missing comes back as well.
  const isBack = (column: string) =>
    restores ? `(marks.${column} IS NULL AND excluded.${column} IS NOT NULL)` : '0'
  const wins = (column: string, time: string) =>
    `(excluded.${time} > marks.${time} OR ${isBack(column)})`
  const winsBookmark = wins('bookmarked_at', 'bookmark_changed_at')
  const winsNote = wins('note', 'note_changed_at')
  const bookmark = `CASE WHEN ${winsBookmark} THEN excluded.bookmarked_at ELSE marks.bookmarked_at END`
  const noteText = `CASE WHEN ${winsNote} THEN excluded.note ELSE marks.note END`
  const changedAt = (column: string, time: string) =>
    `${time} = max(excluded.${time}, marks.${time} + ${isBack(column)})`
  for (const [
    articleId,
    read,
    bookmarkedAt,
    openedAt,
    seconds,
    updatedAt,
    note,
    bookmarkChangedAt = bookmarkedAt === null ? 0 : updatedAt,
    noteChangedAt = note === null ? 0 : updatedAt,
  ] of snapshot.marks) {
    if (isForeign(articleId)) continue
    add(
      `INSERT INTO marks (user_id, article_id, read, bookmarked_at, opened_at, seconds, updated_at, note,
        bookmark_changed_at, note_changed_at, saved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, article_id) DO UPDATE SET
        read = CASE WHEN excluded.updated_at > marks.updated_at THEN excluded.read ELSE marks.read END,
        bookmarked_at = ${bookmark}, note = ${noteText},
        opened_at = coalesce(marks.opened_at, excluded.opened_at), seconds = max(marks.seconds, excluded.seconds),
        saved_at = CASE WHEN marks.bookmarked_at IS ${bookmark} AND marks.note IS ${noteText} THEN marks.saved_at
          WHEN ${bookmark} IS NULL AND ${noteText} IS NULL THEN NULL ELSE ? END,
        muted = CASE WHEN ${bookmark} IS NULL AND ${noteText} IS NULL THEN marks.muted ELSE 0 END,
        updated_at = max(excluded.updated_at, marks.updated_at),
        ${changedAt('bookmarked_at', 'bookmark_changed_at')}, ${changedAt('note', 'note_changed_at')}
        WHERE excluded.updated_at > marks.updated_at OR ${winsBookmark} OR ${winsNote}`,
      [
        userId,
        idHere(articleId),
        read,
        bookmarkedAt,
        openedAt,
        seconds,
        updatedAt,
        note,
        bookmarkChangedAt,
        noteChangedAt,
        // The time of its arrival, so a folder on this device does not miss what was saved on another one.
        bookmarkedAt !== null || note !== null ? now : null,
        now,
      ],
    )
  }
  const [people] = await db.all<{ count: number }>('SELECT count(*) AS count FROM users')
  const isAlone = !isShared || (people?.count ?? 0) < 2
  for (const saved of snapshot.bookmarks) {
    if (isForeign(saved.id)) continue
    const id = idHere(saved.id)
    // Where the feed brought only a teaser, the text that was saved is the better one.
    if (isAlone && saved.words >= teaserWords)
      add(
        `UPDATE articles SET full_content = ?, full_outdated = 1 WHERE id = ? AND words < ${teaserWords} AND full_content IS NULL`,
        [saved.content, saved.id],
      )
    let source = feedId(saved.feedUrl)
    if (isShared) {
      // The feed brought it already.
      if (id === saved.id) continue
      const url = privateFeed(saved.feedUrl, userId)
      source = feedId(url)
      add(
        `INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) SELECT ?, ?, ?, site_url, title FROM feeds WHERE id = ?`,
        [source, url, saved.feedUrl, feedId(saved.feedUrl)],
      )
    }
    add(
      `INSERT OR IGNORE INTO articles (id, feed_id, guid, url, title, excerpt, content, author, image_url, words, published_at,
        fetched_at, story_id) SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM feeds WHERE id = ?`,
      [
        id,
        saved.guid,
        saved.url,
        saved.title,
        saved.excerpt,
        saved.content,
        saved.author,
        saved.imageUrl,
        saved.words,
        saved.publishedAt,
        snapshot.savedAt,
        id,
        source,
      ],
    )
    statements.push(indexStatement(id, saved.title, saved.excerpt, htmlToText(saved.content)))
  }
  for (const text of snapshot.aiTexts) {
    if (isForeign(text.id)) continue
    add(
      `INSERT INTO ai_texts (user_id, article_id, title, excerpt, reason, model, prompt, content, content_model, content_prompt,
        created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, article_id) DO UPDATE SET
        content = coalesce(content, excluded.content), content_model = coalesce(content_model, excluded.content_model),
        content_prompt = coalesce(content_prompt, excluded.content_prompt)`,
      [
        userId,
        idHere(text.id),
        text.title,
        text.excerpt,
        text.reason,
        text.model,
        text.prompt,
        text.content,
        text.contentModel,
        text.contentPrompt,
        text.createdAt,
      ],
    )
  }
  for (const summary of snapshot.summaries) {
    add(
      `INSERT INTO summaries (id, user_id, kind, topic, title, content, sources, model, prompt, articles, starts_at, ends_at,
        created_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, id) DO UPDATE SET
        topic = excluded.topic, title = excluded.title, content = excluded.content, sources = excluded.sources,
        model = excluded.model, prompt = excluded.prompt, articles = excluded.articles, starts_at = excluded.starts_at,
        ends_at = excluded.ends_at, created_at = excluded.created_at, deleted = excluded.deleted
        WHERE excluded.created_at > summaries.created_at`,
      [
        summary.id,
        userId,
        summary.kind,
        summary.topic,
        summary.title,
        summary.content,
        JSON.stringify(summary.sources),
        summary.model,
        summary.prompt,
        summary.articles,
        summary.startsAt,
        summary.endsAt,
        summary.createdAt,
        Number(summary.deleted),
      ],
    )
  }
  for (const part of chunk(statements, 60)) await db.batch(part)
  await joinFolders(db, userId, now)
  return (await newest(db, userId)) !== before
}

type Setting = { value: unknown; updatedAt: number }

/**
 * The later one wins. In a group of settings, that counts for each of them: what only the earlier one knows stays, and
 * then both devices take the result, which is later than what they had.
 */
function joinSetting(there: Setting & { key: string }, here?: Setting): Setting {
  const { key } = there
  const value = withoutFolder(key, there.value)
  if (!(here && key in settingsShape && isRecord(value) && isRecord(here.value)))
    return { value, updatedAt: there.updatedAt }
  const mine = withoutFolder(key, here.value) as Record<string, unknown>
  const isLater = there.updatedAt > here.updatedAt
  const [first, last] = isLater ? [mine, value] : [value, mine]
  const joined = { ...first, ...last }
  const isMore = Object.keys(joined).length > Object.keys(last).length
  return {
    value: 'folder' in here.value ? { ...joined, folder: here.value.folder } : joined,
    updatedAt: isMore ? Math.max(there.updatedAt, here.updatedAt) + 1 : there.updatedAt,
  }
}

/**
 * Two devices that began with the same feeds have the same folders under different ids. The oldest one of each name
 * takes the feeds and rules of the others, also of one that is gone already and that a late change still names. Every
 * device comes to the same result on its own. A feed or rule only gets a little later by that, so that a change from
 * another device that is still on its way wins.
 */
async function joinFolders(db: Db, userId: string, now: number): Promise<void> {
  const folders = await db.all<{ id: string; name: string; options: string; deleted: number }>(
    `SELECT id, name, options, deleted FROM folders f WHERE user_id = ? AND (deleted = 0
      OR EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = f.user_id AND s.folder_id = f.id)
      OR EXISTS (SELECT 1 FROM rules r WHERE r.user_id = f.user_id AND instr(r.spec, json_quote(f.id)) > 0))
      ORDER BY deleted, id`,
    [userId],
  )
  for (const [keep, ...others] of Map.groupBy(folders, ({ name }) =>
    name.trim().toLowerCase(),
  ).values()) {
    if (!keep || keep.deleted) continue
    for (const { id, options, deleted } of others) {
      const [from, to] = [JSON.stringify(id), JSON.stringify(keep.id)]
      await db.batch([
        {
          sql: 'UPDATE subscriptions SET folder_id = ?, updated_at = updated_at + 1 WHERE user_id = ? AND folder_id = ?',
          params: [keep.id, userId, id],
        },
        {
          sql: `UPDATE rules SET spec = replace(spec, ?, ?), updated_at = updated_at + 1
            WHERE user_id = ? AND instr(spec, ?) > 0`,
          params: [from, to, userId, from],
        },
        ...(deleted
          ? []
          : [
              {
                sql: "UPDATE folders SET options = ?, updated_at = ? WHERE user_id = ? AND id = ? AND options = '{}' AND ? <> '{}'",
                params: [options, now, userId, keep.id, options],
              },
              {
                sql: 'UPDATE folders SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?',
                params: [now, userId, id],
              },
            ]),
      ])
    }
  }
}

/**
 * Articles that no feed of this server brought are one person's word, and their ids can be guessed. Everyone gets a
 * copy of their own, so nobody writes into the bookmarks of others.
 */
async function copiesFor(
  db: Db,
  userId: string,
  { bookmarks }: Snapshot,
): Promise<Map<string, string>> {
  const known = new Set<string>()
  for (const ids of chunk(bookmarks.map(({ id }) => id))) {
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM articles a JOIN feeds f ON f.id = a.feed_id WHERE a.id IN (${marks(ids.length)})
        AND f.url NOT LIKE '%#only-%'`,
      ids,
    )
    for (const { id } of rows) known.add(id)
  }
  const own = await db.all<{ id: string }>(
    "SELECT article_id AS id FROM marks WHERE user_id = ? AND article_id LIKE '%~%'",
    [userId],
  )
  return new Map([
    ...own.map(({ id }) => [realId(id), id] as const),
    ...bookmarks
      .filter(({ id }) => !known.has(id))
      .map(({ id }) => [id, copyId(id, userId)] as const),
  ])
}

/** A feed nobody can subscribe to, because no command takes such an address. It holds one person's bookmarks until the real feed brings those articles. */
const privateFeed = (url: string, userId: string) => `${url}#only-${userId}`

/** Changes whenever something personal changes. */
async function newest(db: Db, userId: string): Promise<string> {
  const tables = {
    folders: 'updated_at',
    subscriptions: 'updated_at',
    settings: 'updated_at',
    rules: 'updated_at',
    marks: 'updated_at + bookmark_changed_at + note_changed_at',
    summaries: 'created_at',
    ai_texts: 'created_at',
  }
  const [row] = await db.all<{ state: string }>(
    `SELECT ${Object.entries(tables)
      .map(
        ([table, column]) =>
          `(SELECT count(*) || ':' || ifnull(sum(${column}), 0) FROM ${table} WHERE user_id = ?)`,
      )
      .join(" || ' ' || ")} AS state`,
    Object.keys(tables).map(() => userId),
  )
  return row?.state ?? ''
}
