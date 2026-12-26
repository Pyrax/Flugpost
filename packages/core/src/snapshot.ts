import { z } from 'zod'
import { providers } from './ai/providers.ts'
import { countWords, htmlToText } from './content/text.ts'
import { isFullText, isUncounted } from './content/whole.ts'
import { UserError } from './context.ts'
import type { Db } from './db.ts'
import { realId } from './id.ts'
import { isNoMail } from './mail/privacy.ts'
import { rulesToSend } from './mail/rules.ts'
import { readOriginals } from './originals.ts'
import { pluginsKey } from './plugins.ts'
import { changedVersions, sentVersions } from './versions.ts'

const phoneModels = providers.flatMap(({ kind, name }) => (kind === 'device' ? [`'${name}'`] : []))
/**
 * SQL for articles that the small AI of a phone left alone, or whose title and summary were forgotten, see
 * ai/forgotten.ts. Another device may still improve them.
 */
export const isLeftAlone = `(prompt = '' AND content IS NULL AND model IN (${["''", ...phoneModels]}))`

/**
 * A snapshot is everything personal: no fetched articles except bookmarked ones, and never a password, an API key or
 * anything from a mailbox.
 * Backups, folder sync, Google Drive and the server all exchange snapshots. Merging is "latest change wins" for each
 * entry, so the order in which devices sync does not matter. Only of a note, nothing gets lost, see notes.ts.
 */
/** A time that every device can show. Pages with a later one than this would not open. */
const stamp = z.number().int().nonnegative().max(8.64e15)
const flag = z.union([z.literal(0), z.literal(1)])
const articleId = z.string().describe('Id of the article, see the id of a bookmark')

const aiText = z
  .object({
    title: z.string().nullable(),
    excerpt: z.string().nullable().describe('The short summary'),
    reason: z.string().nullable().describe('Why the AI wrote another title'),
    model: z.string(),
    prompt: z.string().describe('What the AI was asked for title and summary'),
    content: z
      .string()
      .nullable()
      .describe('The whole text as Markdown, once someone asked for it'),
    contentModel: z.string().nullable(),
    contentPrompt: z.string().nullable().describe('What the AI was asked for the whole text'),
    contentIsStart: z
      .boolean()
      .optional()
      .describe('It covers what the feed sent, and the website may have more'),
    createdAt: stamp.describe('When it was written'),
  })
  .describe('What an AI wrote about an article')
/** Where every push to main puts schemas/, see apps/web/vite.config.ts. Exports and plugins name it, so it stays. */
export const schemaSite = 'https://pyrax.github.io/Flugpost/schemas/'
/** The descriptions are also what `schemas/export.schema.json` tells others, see scripts/schemas.ts. */
export const snapshotSchema = z.object({
  format: z.literal('flugpost'),
  version: z.literal(1).describe('Version of this format'),
  savedAt: stamp.describe('When the file was written, in milliseconds since 1970 as all times'),
  /** Only what is new, see parts.ts. */
  isPart: z.boolean().optional(),
  /** The device that says this, or that a server knows of, when its AI works by itself. See thinkers.ts. */
  thinker: z.string().max(60).optional(),
  folders: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      position: z.number().describe('The smallest one comes first'),
      options: z.record(z.string(), z.unknown()),
      nameChangedAt: stamp.optional(),
      positionChangedAt: stamp.optional(),
      optionsChangedAt: stamp.optional(),
      deletedChangedAt: stamp
        .describe(
          'When it was made, changed or deleted last. Another place among the folders does not count',
        )
        .optional(),
      updatedAt: stamp.describe(
        'The latest of these times. It also counts for each of them that is left out',
      ),
      deleted: z.boolean(),
    }),
  ),
  feeds: z.array(
    z.object({
      url: z
        .url({ protocol: /^https?$/ })
        .describe(
          'Address of the feed as browsers write it, such as with a slash after the host. There is only one entry for each.',
        ),
      movedTo: z
        .string()
        .optional()
        .describe('Where the website has sent it for good, as long as that works'),
      siteUrl: z.string().nullish().describe('The website it belongs to'),
      feedTitle: z.string().describe('What the feed calls itself'),
      folderId: z.string().nullable().describe('Id of its folder'),
      title: z.string().nullable().describe('What the person calls it, when that is another name'),
      options: z.record(z.string(), z.unknown()),
      folderChangedAt: stamp.optional(),
      titleChangedAt: stamp.optional(),
      optionsChangedAt: stamp
        .describe('The later one of the next two. It also counts for each of them that is left out')
        .optional(),
      chosenAt: stamp.describe('When someone last chose an option').optional(),
      asideChangedAt: stamp.describe('When the feed was last set aside or brought back').optional(),
      addedAt: stamp.describe(
        'When it was followed. Articles from more than a week before that count as read, except for the newest five.',
      ),
      removedAt: stamp
        .describe('When it was removed before that, if other devices may have missed it')
        .optional(),
      updatedAt: stamp.describe(
        'When it was followed, changed, removed, set aside or brought back last. It also counts for each time that is left out.',
      ),
      deleted: z
        .boolean()
        .describe('True when it was removed, and also as long as it is set aside'),
    }),
  ),
  settings: z.array(
    z.object({
      key: z
        .string()
        .describe('Name of the setting, with its group before a dot, such as ai.titles'),
      value: z.unknown(),
      updatedAt: stamp,
    }),
  ),
  rules: z
    .array(
      z.object({
        id: z.string(),
        kind: z
          .enum(['mute', 'alert', 'save'])
          .describe('mute hides articles, alert tells about them, save bookmarks them'),
        name: z.string(),
        spec: z.unknown(),
        enabled: z.boolean(),
        updatedAt: stamp,
        deleted: z.boolean(),
      }),
    )
    .describe('Alerts and filters'),
  /** Backups from the first days end with the note. */
  marks: z
    .array(
      z.tuple([
        articleId,
        flag.describe('1 when it was read'),
        stamp.describe('When it was bookmarked').nullable(),
        stamp.describe('When it was opened').nullable(),
        z.number().int().nonnegative().max(8.64e15).describe('How many seconds it was read'),
        stamp.describe(
          'When it was last marked as read or unread, or first opened if nobody had done that. 0 when nobody did either.',
        ),
        z.string().nullable().describe('The note, as Markdown'),
        stamp.describe('When the bookmark was set or removed').optional(),
        stamp.describe('When the note changed').optional(),
      ]),
    )
    .describe(
      'What the person did with an article. Without an entry here, a bookmark does not show',
    ),
  notes: z
    .array(
      z.tuple([
        articleId,
        z.object({
          until: stamp.describe('Every text of the note from before then was replaced'),
          seen: z.array(z.string()).describe('The names of texts after it that were replaced'),
          parts: z
            .array(z.tuple([stamp, z.string()]))
            .optional()
            .describe('Texts that were written without knowing of each other, each with its time'),
        }),
      ]),
    )
    .optional()
    .describe(
      'Which texts a note has replaced. Without it, Flugpost may keep both texts where there is a note already.',
    ),
  bookmarks: z
    .array(
      z.object({
        id: z
          .string()
          .describe(
            'Flugpost makes it from the address of the feed and the guid, see articleId in packages/core/src/feed/parse.ts. With any other one, the article is there twice once the feed brings it.',
          ),
        feedUrl: z
          .string()
          .describe('Address of the feed. It needs an entry in feeds, which can be a deleted one'),
        guid: z.string().describe('What the feed calls the article'),
        url: z.string().nullable(),
        discussion: z.string().optional().describe('Where people discuss it'),
        title: z.string(),
        excerpt: z.string().describe('The first sentences, without formatting'),
        content: z.string().describe('The article as HTML'),
        author: z.string().nullable(),
        imageUrl: z.string().nullable(),
        words: z.number().describe('How many words it has'),
        publishedAt: stamp,
        ai: aiText.optional(),
      }),
    )
    .describe('The articles that were bookmarked or have a note'),
  versions: z
    .array(
      z.object({
        id: articleId,
        at: stamp.describe('Since when the text is known'),
        backAt: stamp
          .describe('When it came back after another text had taken its place')
          .nullable(),
        title: z.string(),
        content: z.string().describe('What the feed sent, as HTML'),
        whole: z
          .string()
          .nullable()
          .describe('The whole article as HTML, where it was loaded from the website'),
      }),
    )
    .optional()
    .describe('Texts that articles had before and after an edit'),
  readTexts: z
    .array(z.tuple([articleId, stamp]))
    .optional()
    .describe('For articles with versions: since when the text is known that was read last'),
  /** A longer mark would be refused by the versions of Flugpost that do not know of it. */
  originals: z
    .array(
      z.tuple([
        articleId,
        flag.describe('1 when the original title is wanted'),
        stamp.describe('When that was chosen'),
      ]),
    )
    .optional()
    .describe('For which articles someone wants the original title or the one by an AI'),
  /** So that a phone shows the work of a computer or server. */
  aiTexts: z.array(aiText.extend({ id: articleId })).describe('What an AI wrote lately'),
  summaries: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['visit', 'day', 'week', 'month', 'topic']),
      topic: z.string().nullable(),
      title: z.string(),
      content: z.string().describe('Markdown. [1] points to the first source'),
      sources: z.array(
        z.object({
          id: articleId,
          title: z.string(),
          outlet: z.string(),
          url: z.string().nullable(),
        }),
      ),
      model: z.string().nullable().describe('null for a list of titles that no AI wrote'),
      prompt: z.string().nullable().describe('What the AI was asked'),
      articles: z.number().describe('How many articles it covers'),
      startsAt: stamp,
      endsAt: stamp,
      createdAt: stamp,
      deleted: z.boolean(),
    }),
  ),
})
export type Snapshot = z.infer<typeof snapshotSchema>

/** What an AI wrote, also about the bookmarks. */
export const aiTextsIn = ({ aiTexts, bookmarks }: Snapshot): Snapshot['aiTexts'] => [
  ...aiTexts,
  ...bookmarks.flatMap(({ id, ai }) => (ai ? [{ id, ...ai }] : [])),
]

/** What came from elsewhere. `problem` tells the person what is wrong when it does not have this form. */
export function checkSnapshot(data: unknown, problem: string): Snapshot {
  const parsed = snapshotSchema.safeParse(data)
  if (parsed.success) return parsed.data
  throw new UserError(problem)
}

/**
 * Kept on the device: secrets, times that only make sense here, and plugins, which are code a person allowed there. The
 * others only learn their names, see extras.ts.
 */
export const isPrivate = (key: string) =>
  key.startsWith('secret:') ||
  key.startsWith('device:') ||
  key.startsWith('plugin:') ||
  key === 'news-sent' ||
  // Of two devices in different places, each would write its own again and again.
  key === 'timeZone' ||
  // Each phone has a contract of its own.
  key === 'wifiOnly' ||
  // Whoever has a look of their own on one device wants another one elsewhere.
  key === 'ownLook' ||
  // A folder of this device.
  key === 'markdown.folder' ||
  key === pluginsKey

/**
 * The time of a name or a folder that a feed was added with. That is less than any choice made for the feed later, and
 * of two such, the one of the device that had the feed first counts.
 */
export const addedTime = (addedAt: number) => Math.floor((4e12 - addedAt) / 10)

/** For so long, devices tell each other what was read. An export has all of it. */
export const sentDays = 120
/** From when on the summaries travel every day. Those of the months before are in the files of months.ts. */
export function summariesSince(time: number): number {
  const date = new Date(time - sentDays * 86_400_000)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth())
}
/** How long a device can be away and still learns what was removed in the meantime. */
export const traceDays = 730

// biome-ignore lint/suspicious/noExplicitAny: whole rows go straight into the snapshot, whose schema checks them again
type Row = Record<string, any>

/** What a snapshot takes of the long lists: reading of so many days, or only what changed after a point in time. */
type Span = ({ days: number } | { since: number }) & {
  /** Leaves out what is long ago and only came here lately by syncing, because the place has it already. */
  isOwn?: boolean
  /** Without their texts, which are nearly all of a snapshot, or no bookmarks at all. */
  bookmarks?: 'brief' | 'none'
}

/**
 * SQL for marks with more than reading. The index `marks_kept` has them by the time of their latest change. What came
 * here later counts from then on, because a rule or a backup may bring something with a time that is long ago.
 */
const isKept = (alias: string) =>
  [
    'bookmarked_at IS NOT NULL',
    'note IS NOT NULL',
    'bookmark_changed_at > 0',
    'note_changed_at > 0',
  ]
    .map((condition) => `${alias}.${condition}`)
    .join(' OR ')
const keptAfter = (alias: string, { isOwn }: Pick<Span, 'isOwn'>) => {
  const changed = `max(${alias}.bookmark_changed_at, ${alias}.note_changed_at)`
  const saved = `ifnull(${alias}.saved_at, 0)`
  return `(${isKept(alias)}) AND max(${alias}.bookmark_changed_at, ${alias}.note_changed_at, ${saved}) > ?${
    // A rule gives its bookmarks the time 1.
    isOwn ? ` AND iif(${changed} > 1, ${changed}, ${saved}) > ?` : ''
  }`
}

/** Bookmarks and articles with a note, in the order in which they were published. */
export async function readBookmarks(
  db: Db,
  userId: string,
  {
    isOwn,
    isBrief,
    since = -1,
    between = [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
    only,
  }: {
    isOwn?: boolean
    isBrief?: boolean
    since?: number
    between?: readonly [number, number]
    /** The ids of the articles, as they are in the database. */
    only?: string[]
  } = {},
  idOf = realId,
): Promise<Snapshot['bookmarks']> {
  const content = isBrief
    ? `CASE WHEN ${isUncounted('a')} THEN a.full_content ELSE '' END`
    : `CASE WHEN ${isFullText('a')} THEN a.full_content ELSE a.content END`
  // Between two whole snapshots, what an AI wrote travels on its own.
  const ai =
    since < 0
      ? `(SELECT json_object('title', t.title, 'excerpt', t.excerpt, 'reason', t.reason, 'model', t.model, 'prompt', t.prompt,
        'content', ${isBrief ? 'NULL' : 't.content'}, 'contentModel', t.content_model, 'contentPrompt', t.content_prompt,
        'contentIsStart', json(iif(t.content_is_start = 1, 'true', 'false')), 'createdAt', t.created_at)
        FROM ai_texts t WHERE t.user_id = m.user_id AND t.article_id = m.article_id AND NOT ${isLeftAlone})`
      : 'NULL'
  const changed = keptAfter('m', { isOwn })
  const times = isOwn ? [since, since] : [since]
  // The whole text may come long after the bookmark. And to find a few, nobody has to go through all that is kept.
  const [isWanted, wanted] = only
    ? ['m.article_id IN (SELECT value FROM json_each(?))', [JSON.stringify(only)]]
    : [
        `(${changed} ${since < 0 ? '' : 'OR m.whole_at > ?'})`,
        since < 0 ? times : [...times, since],
      ]
  const rows = await db.all<Row>(
    `SELECT a.id, f.url AS feed_url, a.guid, a.url, a.discussion, a.title, a.excerpt, a.author, a.image_url, a.words, a.published_at,
      ${isUncounted('a')} AS isUncounted, ${content} AS content, ${ai} AS ai FROM marks m JOIN articles a ON a.id = m.article_id JOIN feeds f ON f.id = a.feed_id
      WHERE m.user_id = ? AND ${isNoMail('m.article_id')} AND ${isWanted}
      AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) AND a.published_at BETWEEN ? AND ?
      ORDER BY a.published_at, a.id`,
    [userId, ...wanted, ...between],
  )
  return rows.map((row) => ({
    id: idOf(row.id),
    feedUrl: row.feed_url.replace(/#only-[^#]*$/, ''),
    guid: row.guid,
    url: row.url,
    ...(row.discussion && { discussion: row.discussion }),
    title: row.title,
    excerpt: row.excerpt,
    content: isBrief ? '' : row.content,
    author: row.author,
    imageUrl: row.image_url,
    words: row.isUncounted ? countWords(htmlToText(row.content)) : row.words,
    publishedAt: row.published_at,
    ...(row.ai && { ai: JSON.parse(row.ai) }),
  }))
}

export async function readSummaries(
  db: Db,
  userId: string,
  condition: string,
  params: number[],
): Promise<Snapshot['summaries']> {
  const rows = await db.all<Row>(
    // One that also tells of emails stays with them.
    `SELECT * FROM summaries WHERE user_id = ? AND kind <> 'visit' AND ${condition} AND sources NOT LIKE '%"id":"mail-%' ORDER BY created_at, id`,
    [userId, ...params],
  )
  return rows.map((row) => ({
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
  }))
}

function readAll(db: Db, userId: string, now: number, span: Span, idOf: (id: string) => string) {
  const isRecent = 'since' in span
  // Whole days, so that an old entry that drops out does not send everything again every few minutes.
  const today = now - (now % 86_400_000)
  const since = isRecent ? span.since : today - span.days * 86_400_000
  const keptSince = isRecent ? span.since : -1
  return Promise.all([
    db.all<Row>('SELECT * FROM folders WHERE user_id = ?', [userId]),
    db.all<Row>(
      `SELECT s.*, f.url, f.site_url, f.title AS feed_title,
        CASE WHEN f.fetch_url <> f.url AND f.error IS NULL AND f.fetched_at > ? THEN f.fetch_url END AS moved_to
        FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? AND ${isNoMail('s.feed_id')}`,
      [today - 7 * 86_400_000, userId],
    ),
    // What a storage has seen is among the private ones, and can be a megabyte.
    db.all<Row>("SELECT * FROM settings WHERE user_id = ? AND key NOT LIKE 'device:%'", [userId]),
    rulesToSend(db, userId),
    // There are tens of thousands of them. In one row for a thousand, they are there much sooner. A note can be long, so
    // it gets a row of its own.
    db.all<{ marks: string; texts: string; notes: string }>(
      `SELECT json_group_array(json(mark)) AS marks, json_group_array(json(text)) FILTER (WHERE text IS NOT NULL) AS texts,
        json_group_array(json(note)) FILTER (WHERE note IS NOT NULL) AS notes FROM (${[
          'm.updated_at > ?',
          `NOT m.updated_at > ? AND ${keptAfter('m', span)}`,
        ]
          .map(
            (
              condition,
            ) => `SELECT json_array(m.article_id, m.read, m.bookmarked_at, m.opened_at, m.seconds, m.updated_at, m.note,
            m.bookmark_changed_at, m.note_changed_at) AS mark, iif(m.note IS NULL, m.rowid / 1000, -m.rowid) AS part,
            CASE WHEN m.opened_at IS NOT NULL AND m.text_at IS NOT NULL
              AND EXISTS (SELECT 1 FROM versions v WHERE v.article_id = m.article_id AND v.user_id IN ('', m.user_id))
              THEN json_array(m.article_id, m.text_at) END AS text,
            iif(m.note_past IS NULL, NULL, json_array(m.article_id, json(m.note_past))) AS note
            FROM marks m WHERE m.user_id = ? AND ${isNoMail('m.article_id')} AND ${condition}`,
          )
          .join(' UNION ALL ')}) GROUP BY part`,
      [userId, since, userId, since, keptSince, ...(span.isOwn ? [keptSince] : [])],
    ),
    span.bookmarks === 'none'
      ? []
      : readBookmarks(
          db,
          userId,
          { isOwn: span.isOwn, isBrief: span.bookmarks === 'brief', since: keptSince },
          idOf,
        ),
    db.all<Row>(
      `SELECT * FROM ai_texts WHERE user_id = ? AND ${isNoMail('article_id')} AND created_at > ? AND NOT ${isLeftAlone} ORDER BY created_at DESC LIMIT 1500`,
      [userId, Math.max(today - 14 * 86_400_000, keptSince)],
    ),
    readSummaries(db, userId, '(created_at > ? OR (deleted = 1 AND created_at > ?))', [
      isRecent ? since : Math.min(since, summariesSince(now)),
      keptSince,
    ]),
    isRecent ? changedVersions(db, userId, span.since) : sentVersions(db, userId, today),
    // There are few of them, and the article may be a bookmark from years ago.
    readOriginals(db, userId, keptSince),
  ])
}

/** `idOf` names an article. Other devices know nothing of the copies that a server makes for one person. */
export async function takeSnapshot(
  db: Db,
  userId: string,
  now: number,
  span: Span = { days: sentDays },
  idOf = realId,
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
    originals,
  ] = await readAll(db, userId, now, span, idOf)
  return {
    format: 'flugpost',
    version: 1,
    savedAt: now,
    folders: folders.map((row) => ({
      id: row.id,
      name: row.name,
      position: row.position,
      options: JSON.parse(row.options),
      nameChangedAt: row.name_changed_at,
      positionChangedAt: row.position_changed_at,
      optionsChangedAt: row.options_changed_at,
      deletedChangedAt: row.updated_at,
      updatedAt: Math.max(row.updated_at, row.position_changed_at),
      deleted: row.deleted === 1,
    })),
    feeds: feeds.map((row) => ({
      url: row.url,
      ...(row.moved_to && { movedTo: row.moved_to }),
      siteUrl: row.site_url,
      feedTitle: row.feed_title,
      folderId: row.folder_id,
      title: row.title,
      options: { ...JSON.parse(row.options), ...(row.aside && { aside: true }) },
      folderChangedAt: row.folder_changed_at,
      titleChangedAt: row.title_changed_at,
      optionsChangedAt: Math.max(row.options_changed_at, row.aside_changed_at),
      chosenAt: row.options_changed_at,
      asideChangedAt: row.aside_changed_at,
      addedAt: row.added_at,
      ...(row.removed_at && row.removed_at < row.added_at && { removedAt: row.removed_at }),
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
    rules,
    marks: states
      .flatMap(({ marks }) => JSON.parse(marks) as Snapshot['marks'])
      .map(([id, ...mark]) => [idOf(id), ...mark]),
    notes: states
      .flatMap(({ notes }) => JSON.parse(notes) as NonNullable<Snapshot['notes']>)
      .map(([id, past]) => [idOf(id), past]),
    bookmarks,
    versions: versions.map((version) => ({ ...version, id: idOf(version.id) })),
    readTexts: states
      .flatMap(({ texts }) => JSON.parse(texts) as [string, number][])
      .map(([id, at]) => [idOf(id), at]),
    originals: originals.map(([id, ...choice]) => [idOf(id), ...choice]),
    aiTexts: texts.map((row) => ({
      id: idOf(row.article_id),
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
    summaries,
  }
}
