import { isForgotten } from './ai/forgotten.ts'
import { breathe } from './breathe.ts'
import { htmlToText } from './content/text.ts'
import { teaserWords } from './content/whole.ts'
import type { Context } from './context.ts'
import { chunk, type Db, first, marks, runAll, type Statement } from './db.ts'
import { feedId } from './feed/parse.ts'
import { mayOpen } from './http.ts'
import { copyId, realId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { rulesToTake } from './mail/rules.ts'
import { withoutKnown } from './parts.ts'
import { isReachable } from './readers.ts'
import { ruleSpec } from './rules.ts'
import { indexAgainStatement, indexMissingStatement } from './search.ts'
import { settingRows } from './settings.ts'
import { addedTime, aiTextsIn, isLeftAlone, isPrivate, type Snapshot } from './snapshot.ts'
import { rememberKnown, sameTextAt, settleEdits, versionStatements } from './versions.ts'

const day = 86_400_000

/**
 * Returns false when the snapshot held nothing new, so that open windows are not reloaded for nothing.
 * On a server, bookmarks of articles that the server never saw stay with the person who sent them.
 * `restores` also brings back what was removed after the snapshot, and tells other devices that it is back.
 */
export async function mergeSnapshot(
  { db, userId, host, now: clock }: Context,
  snapshot: Snapshot,
  restores: boolean,
): Promise<boolean> {
  const now = clock()
  const isShared = host.kind === 'server'
  const people = await first<{ count: number }>(db, 'SELECT count(*) AS count FROM users')
  /** Nobody else reads what one person says about a feed or an article. */
  const isAlone = !isShared || (people?.count ?? 0) < 2
  const sent = isShared ? await withCopies(db, userId, snapshot) : snapshot
  const news = snapshot.isPart ? sent : await withoutKnown(db, userId, sent, now)
  const before = await newest(db, userId, news)
  await runAll(db, [
    // First, because this looks which folders are gone.
    ...feedStatements(userId, news.feeds, restores),
    ...(isAlone ? moveStatements(news, now) : []),
    ...folderStatements(userId, news.folders, restores),
    ...settingStatements(userId, news.settings),
  ])
  // First for the marks, which have to know of the edits, and below once more for those that are new.
  const versions = await versionStatements(db, userId, news.versions ?? [], now)
  await runAll(db, versions)
  for (const { sql, params } of markStatements(userId, news, restores, now)) {
    await breathe()
    await db.run(sql, params)
  }
  await runAll(db, [
    ...seenStatements(userId, news),
    // Late, because a rule that is here already is not applied again when the app was closed in between.
    ...ruleStatements(userId, await rulesToTake(db, userId, news.rules, restores), restores),
    ...(await bookmarkStatements(db, userId, news, isShared, isAlone)),
    ...versions,
    ...(await aiTextStatements(db, userId, aiTextsIn(news))),
    ...summaryStatements(userId, news.summaries, restores),
  ])
  // The versions of an article may have come in a round before its mark.
  for (const marks of chunk(news.marks, idsAtOnce)) {
    await settleEdits(
      db,
      marks.map(([id]) => id),
    )
  }
  await joinFolders(db, userId, now)
  return (await newest(db, userId, news)) !== before
}

/** SQL for whether an entry of the snapshot beats the one that is here. */
const isNewer = (table: string, restores: boolean, time = 'updated_at') =>
  `excluded.${time} > ${table}.${time}${restores ? ` OR (${table}.deleted = 1 AND excluded.deleted = 0)` : ''}`

/**
 * SQL that merges an entry whose columns each have a time of their own, because two devices can change it without knowing
 * of each other. `updated_at` is the time of `deleted`. Where two times are the same, all devices have to take the same
 * value.
 */
function mergeParts(table: string, times: Record<string, string>, restores: boolean, stays = '0') {
  const isWanted = `(${isNewer(table, restores)}
    OR (excluded.updated_at = ${table}.updated_at AND excluded.deleted > ${table}.deleted))`
  const parts = Object.entries(times).map(([column, time]) => {
    const wins = `(excluded.${time} > ${table}.${time} OR (excluded.${time} = ${table}.${time}
      AND ifnull(excluded.${column}, '') > ifnull(${table}.${column}, '')))`
    const set = `${column} = CASE WHEN ${wins} THEN excluded.${column} ELSE ${table}.${column} END,
      ${time} = max(excluded.${time}, ${table}.${time})`
    return { wins, set }
  })
  return `DO UPDATE SET ${parts.map(({ set }) => set).join(', ')},
    -- Whoever removed what stays here only believes that from a later time than their own.
    updated_at = CASE WHEN ${isWanted} THEN max(${table}.updated_at + 1,
      excluded.updated_at + (excluded.deleted = 1 AND ${stays})) ELSE ${table}.updated_at END,
    deleted = CASE WHEN ${stays} THEN 0 WHEN ${isWanted} THEN excluded.deleted ELSE ${table}.deleted END
    WHERE ${[isWanted, ...parts.map(({ wins }) => wins)].join(' OR ')}`
}

function folderStatements(userId: string, folders: Snapshot['folders'], restores: boolean) {
  const times = {
    name: 'name_changed_at',
    position: 'position_changed_at',
    options: 'options_changed_at',
  }
  const sql = `INSERT INTO folders (id, user_id, name, name_changed_at, position, position_changed_at, options,
    options_changed_at, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, id) ${mergeParts('folders', times, restores)}`
  return folders.map((folder) => ({
    sql,
    // A version without these times changes a folder as a whole.
    params: [
      folder.id,
      userId,
      folder.name,
      folder.nameChangedAt ?? folder.updatedAt,
      folder.position,
      folder.positionChangedAt ?? folder.updatedAt,
      JSON.stringify(folder.options),
      folder.optionsChangedAt ?? folder.updatedAt,
      folder.deletedChangedAt ?? folder.updatedAt,
      Number(folder.deleted),
    ],
  }))
}

function feedStatements(userId: string, feeds: Snapshot['feeds'], restores: boolean): Statement[] {
  const times = {
    folder_id: 'folder_changed_at',
    title: 'title_changed_at',
    options: 'options_changed_at',
    aside: 'aside_changed_at',
  }
  // A feed that a group assigned stays.
  const stays = 'subscriptions.group_id IS NOT NULL'
  const sql = `INSERT INTO subscriptions (user_id, feed_id, folder_id, folder_changed_at, title, title_changed_at,
    options, options_changed_at, aside, aside_changed_at, added_at, updated_at, deleted)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, feed_id) ${mergeParts('subscriptions', times, restores, stays)}`
  const taken = feeds
    .filter(({ url }) => !url.includes('#only-'))
    .flatMap((feed): Statement[] => {
      const id = feedId(feed.url)
      // Files of the first versions have one time for all of it. Then an empty one never replaces what someone typed.
      const time = feed.updatedAt < feed.addedAt + 1000 ? addedTime(feed.addedAt) : feed.updatedAt
      const { aside = false, ...options } = feed.options
      const isPlain = Object.keys(feed.options).length === 0
      const optionsChangedAt = feed.optionsChangedAt ?? (isPlain ? 0 : time)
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
            JSON.stringify(options),
            feed.chosenAt ?? optionsChangedAt,
            Number(aside),
            feed.asideChangedAt ?? optionsChangedAt,
            feed.addedAt,
            feed.updatedAt,
            Number(feed.deleted),
          ],
        },
      ]
    })
  if (!restores) return taken
  // A folder that comes back gets its feeds again.
  const back = feeds.filter(({ folderId, deleted }) => folderId && !deleted)
  return [
    ...taken,
    ...back.map(({ url, folderId }) => ({
      sql: `UPDATE subscriptions SET folder_id = ?, folder_changed_at = folder_changed_at + 1
        WHERE user_id = ? AND feed_id = ? AND folder_id IS NULL AND group_id IS NULL
        AND EXISTS (SELECT 1 FROM folders f WHERE f.user_id = subscriptions.user_id AND f.id = ? AND f.deleted = 1)`,
      params: [folderId, userId, feedId(url), folderId],
    })),
  ]
}

/**
 * Another device may read a feed at the address where its website has sent it for good, and the first address may be gone
 * by now. That only counts where this device has never read it, or could not for days, as in `isGone` of refresh.ts. No
 * other device leads a feed away from where it works. After a month, the address in an old file may belong to someone else.
 * Whoever follows the new address as well has every article already.
 */
const moveStatements = ({ feeds, savedAt }: Snapshot, now: number): Statement[] =>
  feeds.flatMap(({ url, movedTo }) =>
    movedTo && /^https?:/.test(movedTo) && mayOpen(movedTo, url) && now - savedAt < 30 * day
      ? {
          sql: `UPDATE feeds SET fetch_url = ?, next_fetch_at = 0, failures = 0 WHERE id = ? AND fetch_url = url
            AND (fetched_at IS NULL OR (failures >= 5 AND fetched_at < ?))
            AND NOT EXISTS (SELECT 1 FROM subscriptions WHERE feed_id = ? AND deleted = 0)`,
          params: [movedTo, feedId(url), now - 3 * day, feedId(movedTo)],
        }
      : [],
  )

function settingStatements(userId: string, settings: Snapshot['settings']) {
  const sql = `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE
    SET value = excluded.value, updated_at = excluded.updated_at WHERE excluded.updated_at > settings.updated_at`
  return settings.flatMap(({ key: name, value: whole, updatedAt }) =>
    // Files of the first versions hold a whole group in one entry.
    settingRows({ [name]: whole })
      .filter(([key]) => !isPrivate(key))
      .map(([key, value]) => ({ sql, params: [userId, key, JSON.stringify(value), updatedAt] })),
  )
}

function ruleStatements(userId: string, rules: Snapshot['rules'], restores: boolean) {
  const sql = `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, name = excluded.name, spec = excluded.spec,
    enabled = excluded.enabled, updated_at = max(excluded.updated_at, rules.updated_at + 1), deleted = excluded.deleted
    WHERE ${isNewer('rules', restores)}`
  return rules.flatMap(({ id, kind, name, spec, enabled, updatedAt, deleted }) => {
    const { success, data } = ruleSpec.safeParse(spec)
    if (!success) return []
    const text = JSON.stringify(data)
    return {
      sql,
      params: [id, userId, kind, name, text, Number(enabled), updatedAt, Number(deleted)],
    }
  })
}

/** Marks are written in portions of this size, in which so many characters of a note count as one more mark. */
const marksAtOnce = 1000
const noteWeight = 500

/**
 * What was read, the bookmark and the note each have a time of their own, so that none of them undoes another.
 * From a backup, a bookmark or a note that is missing comes back as well.
 */
function markStatements(
  userId: string,
  { marks: all, readTexts }: Pick<Snapshot, 'marks' | 'readTexts'>,
  restores: boolean,
  now: number,
) {
  const texts = new Map(readTexts)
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
  // Someone who read it on a device that knew of no edit read the text of that time. Marking it as read is no reading.
  // The other device may have learned only later that there is another text than the one that was read there.
  const isTextNews = `(excluded.text_at IS NOT NULL AND CASE WHEN marks.text_at IS NULL
    THEN excluded.updated_at >= marks.updated_at ELSE excluded.text_at > marks.text_at END)`
  const readText = `CASE WHEN ${isTextNews} THEN excluded.text_at
    WHEN excluded.updated_at <= marks.updated_at OR excluded.text_at IS NOT NULL THEN marks.text_at
    WHEN excluded.opened_at IS NULL OR excluded.seconds <= marks.seconds THEN ${sameTextAt} END`
  const sql = `INSERT INTO marks (user_id, article_id, read, bookmarked_at, opened_at, seconds, updated_at, note,
    bookmark_changed_at, note_changed_at, saved_at, text_at) SELECT ?, ${Array.from({ length: 11 }, (_, index) => `value ->> ${index}`)}
    FROM json_each(?) WHERE true ON CONFLICT (user_id, article_id) DO UPDATE SET
    read = CASE WHEN excluded.updated_at > marks.updated_at THEN excluded.read ELSE marks.read END,
    bookmarked_at = ${bookmark}, note = ${noteText},
    opened_at = coalesce(marks.opened_at, excluded.opened_at), seconds = max(marks.seconds, excluded.seconds),
    ${rememberKnown}, text_at = ${readText},
    saved_at = CASE WHEN marks.bookmarked_at IS ${bookmark} AND marks.note IS ${noteText} THEN marks.saved_at
      WHEN ${bookmark} IS NULL AND ${noteText} IS NULL THEN NULL ELSE ? END,
    muted = CASE WHEN ${bookmark} IS NULL AND ${noteText} IS NULL THEN marks.muted ELSE 0 END,
    updated_at = max(excluded.updated_at, marks.updated_at),
    ${changedAt('bookmarked_at', 'bookmark_changed_at')}, ${changedAt('note', 'note_changed_at')}
    WHERE excluded.updated_at > marks.updated_at OR ${isTextNews} OR ${winsBookmark} OR ${winsNote}
    OR excluded.seconds > marks.seconds OR (excluded.opened_at IS NOT NULL AND marks.opened_at IS NULL)`
  const rows = all.map(
    ([
      articleId,
      read,
      bookmarkedAt,
      openedAt,
      seconds,
      updatedAt,
      note,
      bookmarkChangedAt = bookmarkedAt === null ? 0 : updatedAt,
      noteChangedAt = note === null ? 0 : updatedAt,
    ]) => [
      articleId,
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
      texts.get(articleId) ?? null,
    ],
  )
  // A person has tens of thousands of them, so many go in one statement. Cloudflare takes 8 MB, and a note can be long.
  const parts: (typeof rows)[] = []
  let weight = marksAtOnce
  for (const row of rows) {
    const own = 1 + String(row[6] ?? '').length / noteWeight
    if (weight + own > marksAtOnce) {
      parts.push([])
      weight = 0
    }
    weight += own
    parts.at(-1)?.push(row)
  }
  return parts.map((part) => ({ sql, params: [userId, JSON.stringify(part), now] }))
}

/** An alert about an article that was read on another device is no news any more. */
const seenStatements = (userId: string, { marks: all }: Snapshot): Statement[] =>
  chunk(
    all.flatMap(([id, read]) => (read ? [id] : [])),
    idsAtOnce,
  ).map((ids) => ({
    sql: `UPDATE notices SET status = 'seen' WHERE user_id = ? AND kind = 'alert' AND status = 'new'
      AND article_id IN (SELECT m.article_id FROM json_each(?) j JOIN marks m ON m.article_id = j.value
        WHERE m.user_id = ? AND m.read = 1)`,
    params: [userId, JSON.stringify(ids), userId],
  }))

async function bookmarkStatements(
  db: Db,
  userId: string,
  { bookmarks, savedAt }: Snapshot,
  isShared: boolean,
  isAlone: boolean,
): Promise<Statement[]> {
  const statements: Statement[] = []
  const add = (sql: string, params: Statement['params']) => statements.push({ sql, params })
  const here = await articlesHere(
    db,
    bookmarks.flatMap(({ id }) => [id, realId(id)]),
  )
  for (const saved of bookmarks) {
    const { id } = saved
    const original = realId(id)
    // Where the feed brought only a teaser, the text that was saved is the better one.
    if (isAlone && saved.words >= teaserWords && here.get(original)?.isLong === 0) {
      // It may be from before an edit that this device has noticed.
      add(
        `UPDATE articles SET full_content = ?, full_outdated = iif(edited_at IS NULL, 2, 1), words = iif(edited_at IS NULL, ?, words)
          WHERE id = ? AND words < ${teaserWords} AND full_content IS NULL`,
        [saved.content, saved.words, original],
      )
      statements.push(indexAgainStatement(original, htmlToText(saved.content)))
    }
    if (here.get(id)?.isFound) continue
    await breathe()
    let source = feedId(saved.feedUrl)
    if (isShared) {
      // The feed brought it already.
      if (id === original) continue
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
        savedAt,
        id,
        source,
      ],
    )
    statements.push(
      indexMissingStatement(id, saved.title, saved.excerpt, htmlToText(saved.content)),
    )
  }
  return statements
}

/** Which of these are here with all that a bookmark from elsewhere could add. */
async function articlesHere(db: Db, ids: string[]) {
  type Here = { id: string; isLong: number; isFound: number }
  const rows = await db.all<Here>(
    `SELECT id, words >= ${teaserWords} OR full_content IS NOT NULL AS isLong,
      n IN (SELECT rowid FROM articles_fts WHERE rowid = articles.n) AS isFound
      FROM articles WHERE id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  )
  return new Map(rows.map((row) => [row.id, row]))
}

type SentText = Snapshot['aiTexts'][number]

/**
 * What an AI wrote on its own stays when it is here already. A whole text was asked for, so the latest one counts, and
 * its title with it.
 */
async function aiTextStatements(db: Db, userId: string, texts: SentText[]): Promise<Statement[]> {
  const ids = JSON.stringify(texts.map(({ id }) => id))
  const [rows, edits] = await Promise.all([
    db.all<{ id: string; time: number; isWhole: number }>(
      `SELECT article_id AS id, created_at AS time, content IS NOT NULL AND content_model IS NOT NULL AND content_prompt IS NOT NULL AS isWhole
        FROM ai_texts WHERE user_id = ? AND article_id IN (SELECT value FROM json_each(?)) AND NOT ${isLeftAlone}`,
      [userId, ids],
    ),
    db.all<{ id: string; at: number }>(
      `SELECT id, iif(EXISTS (SELECT 1 FROM ai_texts t WHERE t.user_id = ? AND t.article_id = a.id AND t.hidden = 1
        AND ${isForgotten('t')}), ${Number.MAX_SAFE_INTEGER}, edited_at) AS at
        FROM articles a WHERE edited_at IS NOT NULL AND id IN (SELECT value FROM json_each(?))`,
      [userId, ids],
    ),
  ])
  const here = new Map(rows.map((row) => [row.id, row]))
  const editedAt = new Map(edits.map(({ id, at }) => [id, at]))
  const adds = ({ id, content, contentModel, contentPrompt, createdAt }: SentText) => {
    const known = here.get(id)
    if (!known) return true
    if (known.isWhole) return content !== null && createdAt > known.time
    return (content ?? contentModel ?? contentPrompt) !== null
  }
  const news = texts.filter(adds).flatMap((text) => {
    if (text.createdAt >= (editedAt.get(text.id) ?? 0)) return [text]
    // The other device may have read another title and other words than those that are here by now.
    return text.content === null ? [] : [{ ...text, title: null, excerpt: null, reason: null }]
  })
  const isWanted = `excluded.content IS NOT NULL
    AND (ai_texts.content IS NULL OR excluded.created_at > ai_texts.created_at)`
  const take = (condition: string, columns: string[]) =>
    columns.map((name) => `${name} = CASE WHEN ${condition} THEN excluded.${name} ELSE ${name} END`)
  return [
    {
      // What another AI says about them is better.
      sql: `DELETE FROM ai_texts WHERE user_id = ? AND article_id IN (SELECT value FROM json_each(?)) AND ${isLeftAlone}`,
      params: [userId, JSON.stringify(news.map(({ id }) => id))],
    },
    ...news.map((text) => ({
      sql: `INSERT INTO ai_texts (user_id, article_id, title, excerpt, reason, model, prompt, content, content_model, content_prompt,
      content_is_start, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, article_id) DO UPDATE SET
      ${take(`${isWanted} AND excluded.title IS NOT NULL`, ['title', 'reason', 'model', 'prompt'])},
      ${take(isWanted, ['content', 'content_is_start', 'created_at'])},
      content_model = CASE WHEN ${isWanted} THEN excluded.content_model ELSE coalesce(content_model, excluded.content_model) END,
      content_prompt = CASE WHEN ${isWanted} THEN excluded.content_prompt ELSE coalesce(content_prompt, excluded.content_prompt) END,
      excerpt = coalesce(iif(${isWanted}, excluded.excerpt, NULL), excerpt),
      -- Whoever asked for it wants to see it, and it follows the wishes of one person.
      hidden = iif(${isWanted}, 0, hidden), shared = iif(${isWanted}, 0, shared)`,
      params: [
        userId,
        text.id,
        text.title,
        text.excerpt,
        text.reason,
        text.model,
        text.prompt,
        text.content,
        text.contentModel,
        text.contentPrompt,
        Number(text.contentIsStart ?? false),
        text.createdAt,
      ],
    })),
  ]
}

/**
 * The latest one counts, but a list of titles never takes the place of what an AI wrote. That becomes the later one
 * then, so that older versions of Flugpost take it as well.
 */
const summaryStatements = (
  userId: string,
  summaries: Snapshot['summaries'],
  restores: boolean,
): Statement[] => [
  ...summaries
    .filter(({ model, deleted }) => model === null && !deleted)
    .map(({ id, createdAt }) => ({
      sql: `UPDATE summaries SET created_at = ? WHERE user_id = ? AND id = ? AND created_at < ?
        AND model IS NOT NULL AND deleted = 0`,
      params: [createdAt + 1, userId, id, createdAt + 1],
    })),
  ...summaries.map((summary) => ({
    sql: `INSERT INTO summaries (id, user_id, kind, topic, title, content, sources, model, prompt, articles, starts_at, ends_at,
      created_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, id) DO UPDATE SET
      topic = excluded.topic, title = excluded.title, content = excluded.content, sources = excluded.sources,
      model = excluded.model, prompt = excluded.prompt, articles = excluded.articles, starts_at = excluded.starts_at,
      ends_at = excluded.ends_at, created_at = max(excluded.created_at, summaries.created_at + 1), deleted = excluded.deleted
      WHERE ${isNewer('summaries', restores, 'created_at')} OR (excluded.deleted = 0 AND summaries.deleted = 0
      AND excluded.model IS NOT NULL AND (summaries.model IS NULL
        OR (excluded.created_at = summaries.created_at AND excluded.content > summaries.content)))`,
    params: [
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
  })),
]

/**
 * Two devices that began with the same feeds have the same folders under different ids. The oldest one of each name
 * takes the feeds and rules of the others, also of one that is gone already and that a late change still names. Every
 * device comes to the same result on its own. A feed or rule only gets a little later by that, so that a change from
 * another device that is still on its way wins.
 */
async function joinFolders(db: Db, userId: string, now: number): Promise<void> {
  // This device may have given a folder a new name while another one, that did not know of it, joined the folder with
  // its own. The name then counts for what is left.
  await db.run(
    `UPDATE folders SET name = gone.name, name_changed_at = gone.time, updated_at = max(folders.updated_at, gone.time)
      FROM (SELECT name, max(name_changed_at) AS time, options ->> '$.joined' AS joined FROM folders
        WHERE user_id = ? AND deleted = 1 AND joined IS NOT NULL GROUP BY joined) gone
      WHERE folders.user_id = ? AND folders.id = gone.joined AND folders.deleted = 0 AND gone.time > folders.name_changed_at`,
    [userId, userId],
  )
  const folders = await db.all<{ id: string; name: string; options: string; deleted: number }>(
    `SELECT id, name, json_remove(options, '$.joined') AS options, deleted FROM folders f WHERE user_id = ? AND (deleted = 0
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
                sql: `UPDATE folders SET options = ?, options_changed_at = ?, updated_at = ?
                  WHERE user_id = ? AND id = ? AND options = '{}' AND ? <> '{}'`,
                params: [options, now, now, userId, keep.id, options],
              },
              {
                sql: `UPDATE folders SET deleted = 1, updated_at = ?, options = json_set(options, '$.joined', ?), options_changed_at = ?
                  WHERE user_id = ? AND id = ?`,
                params: [now, keep.id, now, userId, id],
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
async function withCopies(db: Db, userId: string, snapshot: Snapshot): Promise<Snapshot> {
  // Naming an article opens nothing: no copy of someone else, and no email, because those never travel.
  const isForeign = (id: string) => id !== realId(id) || isMail(id)
  const bookmarks = snapshot.bookmarks.filter(({ id }) => !isForeign(id))
  const closed = await closedTo(db, userId, snapshot)
  const known = new Set<string>()
  for (const ids of chunk(bookmarks.map(({ id }) => id))) {
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM articles a JOIN feeds f ON f.id = a.feed_id WHERE a.id IN (${marks(ids.length)})
        AND f.url NOT LIKE '%#only-%'`,
      ids,
    )
    for (const { id } of rows) if (!closed.has(id)) known.add(id)
  }
  const own = await Promise.all(
    articlesOf(snapshot).map((articles) =>
      db.all<{ id: string }>(
        'SELECT article_id AS id FROM marks WHERE user_id = ? AND article_id IN (SELECT value || ? FROM json_each(?))',
        [userId, copyId('', userId), articles],
      ),
    ),
  )
  const copies = new Map(own.flat().map(({ id }) => [realId(id), id]))
  const fresh = bookmarks.filter(({ id }) => !known.has(id) && !copies.has(id))
  for (const { id } of fresh) copies.set(id, copyId(id, userId))
  // What came before the bookmark belongs to the copy as well.
  await runAll(
    db,
    fresh.flatMap(({ id }) =>
      ['marks', 'ai_texts', 'versions'].map((table) => ({
        sql: `UPDATE OR IGNORE ${table} SET article_id = ? WHERE user_id = ? AND article_id = ?`,
        params: [copyId(id, userId), userId, id],
      })),
    ),
  )
  const isOpen = (id: string) => !isForeign(id) && (copies.has(id) || !closed.has(id))
  const idHere = (id: string) => copies.get(id) ?? id
  const translate = <Entry extends { id: string }>(entries: Entry[]) =>
    entries.filter(({ id }) => isOpen(id)).map((entry) => ({ ...entry, id: idHere(entry.id) }))
  return {
    ...snapshot,
    marks: snapshot.marks
      .filter(([id]) => isOpen(id))
      .map(([id, ...rest]) => [idHere(id), ...rest]),
    bookmarks: translate(bookmarks),
    versions: translate(snapshot.versions ?? []),
    readTexts: snapshot.readTexts?.map(([id, at]) => [idHere(id), at]),
    aiTexts: translate(snapshot.aiTexts),
  }
}

/** Which articles of a snapshot are here only for others, because the person follows their feed neither here nor there. */
async function closedTo(db: Db, userId: string, snapshot: Snapshot): Promise<Set<string>> {
  const feeds = JSON.stringify(snapshot.feeds.map(({ url }) => feedId(url)))
  const found = await Promise.all(
    articlesOf(snapshot).map((articles) =>
      db.all<{ id: string }>(
        `SELECT a.id FROM articles a WHERE a.id IN (SELECT value FROM json_each(?))
          AND a.feed_id NOT IN (SELECT value FROM json_each(?)) AND NOT ${isReachable}`,
        [articles, feeds, userId, userId],
      ),
    ),
  )
  return new Set(found.flat().map(({ id }) => id))
}

/** A feed nobody can subscribe to, because no command takes such an address. It holds one person's bookmarks until the real feed brings those articles. */
const privateFeed = (url: string, userId: string) => `${url}#only-${userId}`

/** Cloudflare takes 2 MB for one value. */
const idsAtOnce = 20_000

/** The ids of all articles that a snapshot says something about, as JSON. */
const articlesOf = ({ marks, bookmarks, versions = [], aiTexts }: Snapshot) =>
  chunk(
    [...marks.map(([id]) => id), ...[...bookmarks, ...versions, ...aiTexts].map(({ id }) => id)],
    idsAtOnce,
  ).map((ids) => JSON.stringify(ids))

/**
 * Changes whenever something changes that the snapshot has a say in, or when a bookmarked article arrives after its
 * mark. Marks and texts of other articles are left out, because there can be tens of thousands.
 */
async function newest(db: Db, userId: string, snapshot: Snapshot): Promise<string> {
  const state = (tables: Record<string, string>, condition = '') =>
    Object.entries(tables)
      .map(
        ([table, time]) =>
          `(SELECT count(*) || ':' || ifnull(sum(${time}), 0) FROM ${table} WHERE user_id = ?${condition})`,
      )
      .join(" || ' ' || ")
  const short = {
    folders: 'updated_at + name_changed_at + position_changed_at + options_changed_at',
    subscriptions:
      'updated_at + folder_changed_at + title_changed_at + options_changed_at + aside_changed_at',
    settings: 'updated_at',
    rules: 'updated_at',
    summaries: 'created_at',
  }
  const long = {
    marks: 'updated_at + bookmark_changed_at + note_changed_at',
    ai_texts: 'created_at',
    versions: 'at + ifnull(back_at, 0)',
  }
  const ids = 'IN (SELECT value FROM json_each(?))'
  const rows = await Promise.all([
    db.all(
      `SELECT ${state(short)} AS state`,
      Object.keys(short).map(() => userId),
    ),
    ...articlesOf(snapshot).map((articles) =>
      db.all(
        `SELECT ${state(long, ` AND article_id ${ids}`)} || ' ' || (SELECT count(*) FROM articles WHERE id ${ids}) AS state`,
        [...Object.keys(long).flatMap(() => [userId, articles]), articles],
      ),
    ),
  ])
  return JSON.stringify(rows)
}
