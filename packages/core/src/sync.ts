import { breathe } from './breathe.ts'
import { htmlToText } from './content/text.ts'
import { teaserWords } from './content/whole.ts'
import type { Context } from './context.ts'
import { chunk, type Db, marks, runAll, type Statement } from './db.ts'
import { feedId } from './feed/parse.ts'
import { copyId, realId } from './id.ts'
import { ruleSpec } from './rules.ts'
import { indexStatement } from './search.ts'
import { settingRows } from './settings.ts'
import { addedTime, isPrivate, type Snapshot } from './snapshot.ts'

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
  statements.push(...feedStatements(userId, snapshot.feeds, isNewer('subscriptions')))
  // A folder that comes back gets its feeds again.
  for (const { url, folderId, deleted } of snapshot.feeds)
    if (folderId && !deleted && removedFolders.has(folderId))
      add(
        `UPDATE subscriptions SET folder_id = ?, folder_changed_at = folder_changed_at + 1
          WHERE user_id = ? AND feed_id = ? AND folder_id IS NULL AND group_id IS NULL`,
        [folderId, userId, feedId(url)],
      )
  for (const setting of snapshot.settings) {
    // Files of the first versions hold a whole group in one entry.
    for (const [key, value] of settingRows({ [setting.key]: setting.value })) {
      if (isPrivate(key)) continue
      add(
        `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE
          SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at`,
        [userId, key, JSON.stringify(value), setting.updatedAt],
      )
    }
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
    await breathe()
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
  await runAll(db, statements)
  await joinFolders(db, userId, now)
  return (await newest(db, userId)) !== before
}

/** Takes over the feeds. `isNewer` decides whether someone follows a feed or not. */
function feedStatements(userId: string, feeds: Snapshot['feeds'], isNewer: string): Statement[] {
  // The folder, the name and the options each have a time of their own, because two devices can follow a feed without
  // knowing of each other. Where two times are the same, all devices have to take the same one.
  const winsFeed = `(${isNewer}
    OR (excluded.updated_at = subscriptions.updated_at AND excluded.deleted > subscriptions.deleted))`
  const parts = Object.entries({
    folder_id: 'folder_changed_at',
    title: 'title_changed_at',
    options: 'options_changed_at',
  }).map(([column, time]) => {
    const wins = `(excluded.${time} > subscriptions.${time} OR (excluded.${time} = subscriptions.${time}
      AND ifnull(excluded.${column}, '') > ifnull(subscriptions.${column}, '')))`
    const set = `${column} = CASE WHEN ${wins} THEN excluded.${column} ELSE subscriptions.${column} END,
      ${time} = max(excluded.${time}, subscriptions.${time})`
    return { wins, set }
  })
  const sql = `INSERT INTO subscriptions (user_id, feed_id, folder_id, folder_changed_at, title, title_changed_at,
    options, options_changed_at, added_at, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, feed_id) DO UPDATE SET ${parts.map(({ set }) => set).join(', ')},
    updated_at = CASE WHEN ${winsFeed} THEN max(excluded.updated_at, subscriptions.updated_at + 1)
      ELSE subscriptions.updated_at END,
    -- A feed that a group assigned stays.
    deleted = CASE WHEN subscriptions.group_id IS NOT NULL THEN 0 WHEN ${winsFeed} THEN excluded.deleted
      ELSE subscriptions.deleted END
    WHERE ${[winsFeed, ...parts.map(({ wins }) => wins)].join(' OR ')}`
  return feeds
    .filter(({ url }) => !url.includes('#only-'))
    .flatMap((feed) => {
      const id = feedId(feed.url)
      // Files of the first versions have one time for all of it. Then an empty one never replaces what someone typed.
      const time = feed.updatedAt < feed.addedAt + 1000 ? addedTime(feed.addedAt) : feed.updatedAt
      const options = JSON.stringify(feed.options)
      return [
        {
          sql: 'INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) VALUES (?, ?, ?, ?, ?)',
          params: [id, feed.url, feed.url, feed.siteUrl ?? null, feed.feedTitle],
        },
        {
          sql,
          params: [
            userId,
            id,
            feed.folderId,
            feed.folderChangedAt ?? (feed.folderId === null ? 0 : time),
            feed.title,
            feed.titleChangedAt ?? (feed.title === null ? 0 : time),
            options,
            feed.optionsChangedAt ?? (options === '{}' ? 0 : time),
            feed.addedAt,
            feed.updatedAt,
            Number(feed.deleted),
          ],
        },
      ]
    })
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
          sql: 'UPDATE subscriptions SET folder_id = ?, folder_changed_at = folder_changed_at + 1 WHERE user_id = ? AND folder_id = ?',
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
    subscriptions: 'updated_at + folder_changed_at + title_changed_at + options_changed_at',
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
