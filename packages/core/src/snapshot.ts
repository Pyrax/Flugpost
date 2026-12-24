import { z } from 'zod'
import { providers } from './ai/providers.ts'
import { isFullText } from './content/whole.ts'
import { UserError } from './context.ts'
import type { Db } from './db.ts'
import { realId } from './id.ts'
import { isNoMail } from './mail/privacy.ts'
import { pluginsKey } from './plugins.ts'
import { sentVersions } from './versions.ts'

const phoneModels = providers.flatMap(({ kind, name }) => (kind === 'device' ? [`'${name}'`] : []))
/** SQL for articles that the small AI of a phone left alone. A larger one on another device may still improve them. */
export const isLeftAlone = `(prompt = '' AND content IS NULL AND model IN (${phoneModels}))`

/**
 * A snapshot is everything personal: no fetched articles except bookmarked ones, and never a password, an API key or
 * anything from a mailbox.
 * Backups, folder sync, Google Drive and the server all exchange snapshots. Merging is "latest change wins" for each
 * entry, so the order in which devices sync does not matter.
 */
const stamp = z.number().int().nonnegative()
const snapshotSchema = z.object({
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
      folderChangedAt: stamp.optional(),
      titleChangedAt: stamp.optional(),
      optionsChangedAt: stamp.optional(),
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
  /**
   * Texts that articles had before and after an edit, see versions.ts. Older files have none, and a server leaves them
   * out when the device has them already.
   */
  versions: z
    .array(
      z.object({
        id: z.string(),
        at: stamp,
        backAt: stamp.nullable(),
        title: z.string(),
        content: z.string(),
        whole: z.string().nullable(),
      }),
    )
    .optional(),
  /** For articles with versions: since when the text is known that was read last. */
  readTexts: z.array(z.tuple([z.string(), stamp])).optional(),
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
      /** It covers what the feed sent, and the website may have more. */
      contentIsStart: z.boolean().optional(),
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

/** What came from elsewhere. `problem` tells the person what is wrong when it does not have this form. */
export function checkSnapshot(data: unknown, problem: string): Snapshot {
  const parsed = snapshotSchema.safeParse(data)
  if (parsed.success) return parsed.data
  throw new UserError(problem)
}

/** Kept on the device: secrets, times that only make sense here, and plugins, which are code a person allowed there. */
export const isPrivate = (key: string) =>
  key.startsWith('secret:') ||
  key.startsWith('device:') ||
  key.startsWith('plugin:') ||
  key === 'news-sent' ||
  // Of two devices in different places, each would write its own again and again.
  key === 'timeZone' ||
  // A folder of this device.
  key === 'markdown.folder' ||
  key === pluginsKey

/**
 * The time of a name or a folder that a feed was added with. That is less than any choice made for the feed later, and
 * of two such, the one of the device that had the feed first counts.
 */
export const addedTime = (addedAt: number) => Math.floor((4e12 - addedAt) / 10)

/** For so long, devices tell each other what was read. */
export const sentDays = 120
/** Marks travel in portions of this size, in which so many characters of a note count as one more mark. */
export const marksAtOnce = 1000
export const noteWeight = 500
/** How long a device can be away and still learns what was removed in the meantime. */
export const traceDays = 730

// biome-ignore lint/suspicious/noExplicitAny: whole rows go straight into the snapshot, whose schema checks them again
type Row = Record<string, any>

function readAll(db: Db, userId: string, now: number, days: number) {
  // Whole days, so that an old entry that drops out does not send everything again every few minutes.
  const today = now - (now % 86_400_000)
  return Promise.all([
    db.all<Row>('SELECT * FROM folders WHERE user_id = ?', [userId]),
    db.all<Row>(
      `SELECT s.*, f.url, f.site_url, f.title AS feed_title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id
        WHERE s.user_id = ? AND ${isNoMail('s.feed_id')}`,
      [userId],
    ),
    db.all<Row>('SELECT * FROM settings WHERE user_id = ?', [userId]),
    db.all<Row>('SELECT * FROM rules WHERE user_id = ?', [userId]),
    // There are tens of thousands of them. In one row for a thousand, they are there much sooner.
    db.all<{ marks: string }>(
      `SELECT json_group_array(json(mark)) AS marks FROM (SELECT json_array(article_id, read, bookmarked_at, opened_at, seconds,
        updated_at, note, bookmark_changed_at, note_changed_at) AS mark,
        sum(1 + ifnull(length(note), 0) / ${noteWeight}) OVER (ROWS UNBOUNDED PRECEDING) / ${marksAtOnce} AS part
        FROM marks INDEXED BY marks_changed WHERE user_id = ? AND ${isNoMail('article_id')} AND (updated_at > ? OR bookmarked_at IS NOT NULL OR note IS NOT NULL
        OR bookmark_changed_at > 0 OR note_changed_at > 0)) GROUP BY part`,
      [userId, today - days * 86_400_000],
    ),
    db.all<Row>(
      `SELECT a.id, f.url AS feed_url, a.guid, a.url, a.title, a.excerpt, a.author, a.image_url, a.words, a.published_at,
        CASE WHEN ${isFullText('a')} THEN a.full_content ELSE a.content END AS content
        FROM marks m INDEXED BY marks_changed JOIN articles a ON a.id = m.article_id JOIN feeds f ON f.id = a.feed_id
        WHERE m.user_id = ? AND ${isNoMail('m.article_id')} AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`,
      [userId],
    ),
    db.all<Row>(
      `SELECT * FROM ai_texts WHERE user_id = ? AND ${isNoMail('article_id')} AND created_at > ? AND NOT ${isLeftAlone} ORDER BY created_at DESC LIMIT 1500`,
      [userId, today - 14 * 86_400_000],
    ),
    db.all<Row>(
      // One that also tells of emails stays with them.
      `SELECT * FROM summaries WHERE user_id = ? AND kind <> 'visit' AND (created_at > ? OR deleted = 1) AND sources NOT LIKE '%"id":"mail-%'`,
      [userId, today - days * 86_400_000],
    ),
    sentVersions(db, userId, today),
    db.all<{ id: string; at: number }>(
      `SELECT m.article_id AS id, m.text_at AS at FROM marks m WHERE m.user_id = ? AND m.opened_at IS NOT NULL
        AND m.text_at IS NOT NULL AND m.article_id IN (SELECT article_id FROM versions WHERE user_id IN ('', ?)) ORDER BY id`,
      [userId, userId],
    ),
  ])
}

export async function takeSnapshot(
  db: Db,
  userId: string,
  now: number,
  days = sentDays,
): Promise<Snapshot> {
  const [
    folders,
    feeds,
    settings,
    rules,
    states,
    bookmarks,
    texts,
    summaries,
    versions,
    readTexts,
  ] = await readAll(db, userId, now, days)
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
      folderChangedAt: row.folder_changed_at,
      titleChangedAt: row.title_changed_at,
      optionsChangedAt: row.options_changed_at,
      addedAt: row.added_at,
      updatedAt: row.updated_at,
      deleted: row.deleted === 1,
    })),
    settings: settings
      .filter((row) => !isPrivate(row.key))
      .map((row) => ({
        key: row.key,
        value: JSON.parse(row.value),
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
    marks: states
      .flatMap(({ marks }) => JSON.parse(marks) as Snapshot['marks'])
      .map(([id, ...mark]) => [realId(id), ...mark]),
    bookmarks: bookmarks.map((row) => ({
      id: realId(row.id),
      feedUrl: row.feed_url.replace(/#only-[^#]*$/, ''),
      guid: row.guid,
      url: row.url,
      title: row.title,
      excerpt: row.excerpt,
      content: row.content,
      author: row.author,
      imageUrl: row.image_url,
      words: row.words,
      publishedAt: row.published_at,
    })),
    versions: versions.map((version) => ({ ...version, id: realId(version.id) })),
    readTexts: readTexts.map(({ id, at }) => [realId(id), at]),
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
      contentIsStart: row.content_is_start === 1,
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
