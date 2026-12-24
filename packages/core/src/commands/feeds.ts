import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { chunk, first, type Statement } from '../db.ts'
import { catalog } from '../feed/catalog.ts'
import { completeUrl, discover, type FeedCandidate, findAt } from '../feed/discover.ts'
import { packageKinds, readPackages, releasesOf } from '../feed/packages.ts'
import { feedId, hostOf } from '../feed/parse.ts'
import { sourceOfShort, sources } from '../feed/sources.ts'
import { newId } from '../id.ts'
import { applyMutes } from '../muting.ts'
import { readOpml, writeOpml } from '../opml.ts'
import { type FeedRow, markOldRead, refreshDue, refreshFeed } from '../refresh.ts'
import { aiChoices } from '../settings.ts'
import { addedTime } from '../snapshot.ts'

export interface Feed {
  id: string
  url: string
  siteUrl: string | null
  iconUrl: string | null
  title: string
  folderId: string | null
  /** Set when a team administrator assigned this feed. */
  groupId: string | null
  unread: number
  error: string | null
  fetchedAt: number | null
  lastArticleAt: number | null
  options: FeedOptions
}

export interface Folder {
  id: string
  name: string
  unread: number
  options: FolderOptions
}

const folderOptions = z.object({
  notify: z.boolean().optional().describe('False leaves this feed or folder out of notifications'),
  ai: aiChoices
    .optional()
    .describe('What AI does here. Leave a value out to use the general setting.'),
})
export type FolderOptions = z.infer<typeof folderOptions>

const options = folderOptions.extend({
  fullText: z
    .boolean()
    .optional()
    .describe('Load full articles from the website when they are opened'),
})
export type FeedOptions = z.infer<typeof options>

const list = command({
  summary: 'List all feeds and folders with their unread counts',
  effect: 'read',
  input: z.object({}),
  async run({ db, userId }) {
    const [rows, folders] = await Promise.all([
      db.all<Omit<Feed, 'options'> & { options: string }>(
        `SELECT f.id, f.url, f.site_url AS siteUrl, f.icon_url AS iconUrl, coalesce(s.title, f.title) AS title,
          s.folder_id AS folderId, s.group_id AS groupId, f.error, f.fetched_at AS fetchedAt,
          f.last_article_at AS lastArticleAt, s.options,
          (SELECT count(*) FROM articles a LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
            WHERE a.feed_id = f.id AND ifnull(m.read, 0) = 0 AND ifnull(m.muted, 0) = 0) AS unread
          FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? AND s.deleted = 0
          ORDER BY coalesce(s.title, f.title) COLLATE NOCASE`,
        [userId],
      ),
      db.all<{ id: string; name: string; options: string }>(
        'SELECT id, name, options FROM folders WHERE user_id = ? AND deleted = 0 ORDER BY position, name COLLATE NOCASE',
        [userId],
      ),
    ])
    const known = new Set(folders.map((folder) => folder.id))
    const feeds: Feed[] = rows.map((row) => ({
      ...row,
      folderId: row.folderId && known.has(row.folderId) ? row.folderId : null,
      options: JSON.parse(row.options),
    }))
    return {
      feeds,
      folders: folders.map(
        (folder): Folder => ({
          ...folder,
          options: JSON.parse(folder.options),
          unread: feeds.reduce(
            (sum, feed) => (feed.folderId === folder.id ? sum + feed.unread : sum),
            0,
          ),
        }),
      ),
      unread: feeds.reduce((sum, feed) => sum + feed.unread, 0),
    }
  },
})

const howToAdd = 'Enter the address of a website or feed, such as example.com.'
const website = z.string().trim().min(1, howToAdd).max(2000, howToAdd)

const find = command({
  summary:
    'Find the feeds behind a web address, a short form such as @name@mastodon.social, or the name of a well-known outlet',
  effect: 'read',
  opens: 'url',
  input: z.object({ url: website }),
  async run({ http }, { url }): Promise<{ feeds: FeedCandidate[] }> {
    try {
      const source = sourceOfShort(url)
      if (source) return { feeds: await findAt(source, url, http) }
      if (!completeUrl(url)) {
        const words = url.toLowerCase().split(/\s+/)
        const feeds = catalog.filter(({ title }) =>
          words.every((word) => title.toLowerCase().includes(word)),
        )
        if (feeds.length > 0)
          return { feeds: feeds.slice(0, 8).map((feed) => ({ ...feed, description: feed.about })) }
        throw new UserError(howToAdd)
      }
      return { feeds: await discover(url, http) }
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError('This website could not be reached. Check the address and try again.')
    }
  },
})

export async function subscribe(
  context: Context,
  feed: {
    url: string
    title?: string
    /** What this person calls the feed, instead of its own title. */
    name?: string
    siteUrl?: string
    folderId?: string | null
  },
) {
  const { db, userId, now } = context
  const url = completeUrl(feed.url)
  if (!url) throw new UserError('This is not a valid web address.')
  const id = feedId(url)
  const existing = await first<{ deleted: number }>(
    db,
    'SELECT deleted FROM subscriptions WHERE user_id = ? AND feed_id = ?',
    [userId, id],
  )
  if (existing?.deleted === 0) return { id, isNew: false }
  const time = now()
  const title = feed.title?.trim() || hostOf(url)
  await db.batch([
    {
      sql: 'INSERT OR IGNORE INTO feeds (id, url, fetch_url, site_url, title) VALUES (?, ?, ?, ?, ?)',
      params: [id, url, url, feed.siteUrl ?? null, title],
    },
    {
      // When it was followed before, this beats what it had then. But it is only a choice when that was one.
      sql: `INSERT INTO subscriptions (user_id, feed_id, folder_id, folder_changed_at, title, title_changed_at, added_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, feed_id) DO UPDATE SET folder_id = excluded.folder_id,
        folder_changed_at = iif(folder_changed_at < 1e12, folder_changed_at + 1, excluded.updated_at),
        title = excluded.title, title_changed_at = iif(title_changed_at < 1e12, title_changed_at + 1, excluded.updated_at),
        added_at = excluded.added_at, updated_at = excluded.updated_at, deleted = 0`,
      params: [
        userId,
        id,
        feed.folderId ?? null,
        feed.folderId ? addedTime(time) : 0,
        feed.name ?? null,
        feed.name ? addedTime(time) : 0,
        time,
        time,
      ],
    },
  ])
  return { id, isNew: true }
}

async function firstVisit(context: Context, id: string) {
  const feed = await first<FeedRow>(context.db, 'SELECT * FROM feeds WHERE id = ?', [id])
  if (feed && !feed.fetched_at) await refreshFeed(context, feed)
}

const add = command({
  summary: 'Subscribe to a feed. Accepts the address of a feed or of a website that has one.',
  effect: 'write',
  opens: 'url',
  input: z.object({
    url: website,
    folderId: z.string().nullish(),
    title: z.string().trim().max(200).optional(),
  }),
  async run(context, input) {
    let target = { url: input.url, title: input.title, siteUrl: undefined as string | undefined }
    const known = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE url = ?', [
      completeUrl(input.url) ?? '',
    ])
    if (!known) {
      const { feeds } = await find.run(context, { url: input.url })
      const best = feeds[0]
      if (!best) throw new UserError('No feed was found at this address.')
      target = { url: best.url, title: input.title ?? best.title, siteUrl: best.siteUrl }
    }
    const name = input.title ?? catalog.find((feed) => feed.url === target.url)?.title
    const { id, isNew } = await subscribe(context, { ...target, name, folderId: input.folderId })
    await firstVisit(context, id)
    if (isNew) await markOldRead(context, id, context.userId)
    context.changed('feeds', 'articles')
    return { id, isNew }
  },
})

const update = command({
  summary:
    'Rename a feed, move it to a folder or change its options, such as the instructions for the AI',
  effect: 'write',
  input: z.object({
    id: z.string(),
    title: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe('Empty restores the title of the publisher'),
    folderId: z.string().nullable().optional(),
    options: options.optional().describe('Set a value to null to remove it'),
  }),
  async run({ db, userId, now, changed }, { id, title, folderId, options }) {
    const time = now()
    const sets: string[] = []
    const params: (string | number | null)[] = []
    if (title !== undefined)
      sets.push('title = ?, title_changed_at = ?') && params.push(title || null, time)
    if (folderId !== undefined)
      sets.push('folder_id = ?, folder_changed_at = ?') && params.push(folderId, time)
    if (options !== undefined)
      sets.push('options = json_patch(options, ?), options_changed_at = ?') &&
        params.push(JSON.stringify(options), time)
    if (sets.length === 0) return
    await db.run(
      `UPDATE subscriptions SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ? AND feed_id = ?`,
      [...params, time, userId, id],
    )
    changed('feeds')
  },
})

/** Feeds that an administrator assigned are not the person's to remove. */
async function assertOwn({ db, userId }: Context, id: string): Promise<void> {
  const row = await first<{ name: string }>(
    db,
    'SELECT g.name FROM subscriptions s JOIN groups g ON g.id = s.group_id WHERE s.user_id = ? AND s.feed_id = ?',
    [userId, id],
  )
  if (row)
    throw new UserError(
      `This feed comes from the group ${row.name}. An administrator can remove it.`,
    )
}

const remove = command({
  summary: 'Unsubscribe from a feed. Bookmarks from it are kept.',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId, now, changed } = context
    await assertOwn(context, id)
    await db.run(
      'UPDATE subscriptions SET deleted = 1, updated_at = ? WHERE user_id = ? AND feed_id = ?',
      [now(), userId, id],
    )
    changed('feeds', 'articles')
  },
})

const replace = command({
  summary:
    'Replace a feed by the one at another address, for one that has moved. Name, folder, options and what was read stay.',
  effect: 'danger',
  opens: 'url',
  input: z.object({ id: z.string(), url: website }),
  async run(context, input) {
    const { db, userId, now } = context
    const old = await first<{ title: string | null; folder_id: string | null; options: string }>(
      db,
      'SELECT title, folder_id, options FROM subscriptions WHERE user_id = ? AND feed_id = ? AND deleted = 0',
      [userId, input.id],
    )
    if (!old) throw new UserError('This feed is not in your list.')
    await assertOwn(context, input.id)
    const { id, isNew } = await add.run(context, { url: input.url, folderId: old.folder_id })
    if (id === input.id)
      throw new UserError('This address leads to the same feed as before. Nothing was changed.')
    const next = await first<{ title: string; error: string | null }>(
      db,
      `SELECT coalesce(s.title, f.title) AS title, f.error FROM feeds f
        JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? WHERE f.id = ?`,
      [userId, id],
    )
    if (!isNew)
      throw new UserError(`${next?.title} is behind this address and in your list already.`)
    if (next?.error) {
      await remove.run(context, { id })
      throw new UserError(`The feed at this address could not be loaded: ${next.error}`)
    }
    await db.run(
      `UPDATE subscriptions SET title = coalesce(?, title), folder_id = ?, options = ?, updated_at = ?,
        title_changed_at = ?, folder_changed_at = ?, options_changed_at = ? WHERE user_id = ? AND feed_id = ?`,
      [old.title, old.folder_id, old.options, ...Array(4).fill(now()), userId, id],
    )
    await moveMarks(context, input.id, id)
    // Filters and alerts for this feed go along.
    await db.run(
      'UPDATE rules SET spec = replace(spec, ?, ?), updated_at = ? WHERE user_id = ? AND deleted = 0 AND instr(spec, ?) > 0',
      [JSON.stringify(input.id), JSON.stringify(id), now(), userId, JSON.stringify(input.id)],
    )
    await applyMutes(context)
    await remove.run(context, { id: input.id })
    context.changed('feeds', 'articles', 'rules')
    return { id }
  },
})

/** The same articles come with the new address again. What a person read, saved and wrote moves over to them. */
async function moveMarks({ db, userId, now }: Context, from: string, to: string): Promise<void> {
  type Known = { id: string; guid: string; url: string | null }
  const [old, fresh] = await Promise.all([
    db.all<Known>(
      'SELECT a.id, a.guid, a.url FROM articles a JOIN marks m ON m.article_id = a.id AND m.user_id = ? WHERE a.feed_id = ?',
      [userId, from],
    ),
    db.all<Known>('SELECT id, guid, url FROM articles WHERE feed_id = ?', [to]),
  ])
  const byGuid = new Map(fresh.map((article) => [article.guid, article.id]))
  const byUrl = new Map(fresh.map((article) => [article.url, article.id]))
  const statements = old.flatMap(({ id, guid, url }): Statement[] => {
    const next = byGuid.get(guid) ?? (url ? byUrl.get(url) : undefined)
    if (!next) return []
    return [
      {
        sql: `INSERT OR REPLACE INTO marks (user_id, article_id, read, bookmarked_at, muted, opened_at, seconds, note, saved_at, updated_at,
          bookmark_changed_at, note_changed_at) SELECT user_id, ?, read, bookmarked_at, muted, opened_at, seconds, note, saved_at, ?,
          ? * (bookmarked_at IS NOT NULL), ? * (note IS NOT NULL) FROM marks WHERE user_id = ? AND article_id = ?`,
        params: [next, now(), now(), now(), userId, id],
      },
      {
        sql: `UPDATE marks SET bookmarked_at = NULL, note = NULL, saved_at = NULL, opened_at = NULL, seconds = 0, updated_at = ?,
          bookmark_changed_at = iif(bookmarked_at IS NULL, bookmark_changed_at, ?),
          note_changed_at = iif(note IS NULL, note_changed_at, ?) WHERE user_id = ? AND article_id = ?`,
        params: [now(), now(), now(), userId, id],
      },
      // Folders and services have it already.
      {
        sql: 'UPDATE OR IGNORE deliveries SET item_id = ? WHERE user_id = ? AND item_id = ?',
        params: [next, userId, id],
      },
    ]
  })
  for (const part of chunk(statements, 60)) await db.batch(part)
}

const restore = command({
  summary: 'Undo unsubscribing from a feed',
  effect: 'write',
  input: z.object({ id: z.string() }),
  async run({ db, userId, now, changed }, { id }) {
    await db.run(
      'UPDATE subscriptions SET deleted = 0, updated_at = ? WHERE user_id = ? AND feed_id = ?',
      [now(), userId, id],
    )
    changed('feeds', 'articles')
  },
})

const refresh = command({
  summary: 'Check feeds for new articles now',
  effect: 'write',
  input: z.object({
    id: z.string().optional().describe('One feed. Leave out to check all feeds.'),
  }),
  async run(context, { id }) {
    const { db, userId } = context
    const broken = () =>
      db.all<{ id: string; title: string; error: string }>(
        `SELECT f.id, coalesce(s.title, f.title) AS title, f.error FROM feeds f
          JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
          WHERE f.error IS NOT NULL ${id ? 'AND f.id = ?' : ''} ORDER BY title COLLATE NOCASE`,
        id ? [userId, id] : [userId],
      )
    if (id) {
      const feed = await first<FeedRow>(
        db,
        `SELECT f.* FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
          WHERE f.id = ?`,
        [userId, id],
      )
      return { added: feed ? await refreshFeed(context, feed) : 0, broken: await broken() }
    }
    // Feeds checked in the last two minutes are left alone, so pressing the button twice does no harm. One that failed
    // is tried at once, because someone may just have repaired it.
    await context.db.run(
      `UPDATE feeds SET next_fetch_at = 0 WHERE (ifnull(fetched_at, 0) < ? OR error IS NOT NULL) AND id IN
        (SELECT feed_id FROM subscriptions WHERE user_id = ? AND deleted = 0)`,
      [context.now() - 120_000, context.userId],
    )
    const added = await refreshDue(context, context.host.visitsAtOnce ?? 500, (done, total) =>
      context.emit({ type: 'refresh', done, total, userId }),
    )
    return { added, broken: await broken() }
  },
})

const importOpml = command({
  summary: 'Import feeds and folders from an OPML file, the format every feed reader can export',
  effect: 'write',
  opens: 'opml',
  input: z.object({ opml: z.string().max(5_000_000) }),
  async run(context, { opml }) {
    let feeds: ReturnType<typeof readOpml>
    try {
      feeds = readOpml(opml)
    } catch {
      throw new UserError('This is not an OPML file.')
    }
    if (feeds.length === 0) throw new UserError('This file contains no feeds.')
    const here = await list.run(context, {})
    const folders = new Map(here.folders.map((folder) => [folder.name.toLowerCase(), folder.id]))
    const known = new Map(here.feeds.map(({ url, folderId }) => [url, folderId]))
    let added = 0
    for (const feed of feeds) {
      if (known.get(feed.url)) continue // It stays where the person put it.
      const name = feed.folder?.toLowerCase()
      if (feed.folder && name && !folders.has(name))
        folders.set(name, (await addFolder.run(context, { name: feed.folder })).id)
      const place = name && folders.get(name)
      if (known.has(feed.url)) {
        // The folder of the old reader is better than none.
        if (place)
          await context.db.run(
            `UPDATE subscriptions SET folder_id = ?, folder_changed_at = ? WHERE user_id = ? AND feed_id = ?
              AND folder_id IS NULL AND group_id IS NULL`,
            [place, context.now(), context.userId, feedId(feed.url)],
          )
        continue
      }
      const result = await subscribe(context, {
        ...feed,
        name: feed.title,
        folderId: place || null,
      })
      if (!result.isNew) continue
      added++
      // On a server, others may have followed it for long.
      await markOldRead(context, result.id, context.userId)
    }
    context.changed('feeds')
    return { added, skipped: feeds.length - added }
  },
})

const findPackages = command({
  summary:
    'List the packages a program is made of, from an SBOM (CycloneDX or SPDX as JSON), package.json, composer.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod, Gemfile or .csproj',
  effect: 'read',
  input: z.object({ text: z.string().max(20_000_000) }),
  async run(_, { text }) {
    const found = readPackages(text)
    if (!found)
      throw new UserError(
        'No packages were found in this file. It can be an SBOM as JSON, package.json, composer.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod, a Gemfile or a .csproj file.',
      )
    const { packages, others } = found
    if (packages.length === 0)
      throw new UserError(
        `Nobody announces new versions of what is in this file, which comes from ${others.map(({ from }) => from).join(', ')}.`,
      )
    const names = new Map(sources.map(({ id, name }) => [id, name]))
    return {
      packages: packages.map((entry) => ({ ...entry, service: names.get(entry.kind) ?? '' })),
      others,
    }
  },
})

const followPackages = command({
  summary: 'Subscribe to the new versions of packages, in a folder of their own',
  effect: 'write',
  input: z.object({
    packages: z
      .array(z.object({ kind: z.enum(packageKinds), name: z.string().min(1).max(200) }))
      .min(1, 'Choose at least one package.')
      .max(200, 'Choose at most 200 packages at a time.'),
    folder: z.string().trim().min(1).max(80).default('Releases'),
  }),
  async run(context, { packages, folder }) {
    const known: { url: string; name: string }[] = []
    /** Packages that say nowhere where their new versions are announced. */
    const unknown: string[] = []
    let isReachable = false
    for (const part of chunk(packages, 8))
      await Promise.all(
        part.map(async (entry) => {
          const url = await releasesOf(entry, context.http).then(
            (address) => {
              isReachable = true
              return address
            },
            () => undefined,
          )
          if (url) known.push({ url, name: entry.name })
          else unknown.push(entry.name)
        }),
      )
    if (!isReachable) throw new UserError('npm could not be reached. Try again later.')
    if (known.length === 0) return { added: 0, unknown }
    const { folders } = await list.run(context, {})
    const { id: folderId } =
      folders.find(({ name }) => name.toLowerCase() === folder.toLowerCase()) ??
      (await addFolder.run(context, { name: folder }))
    let added = 0
    for (const feed of known) if ((await subscribe(context, { ...feed, folderId })).isNew) added++
    context.changed('feeds')
    return { added, unknown }
  },
})

const exportOpml = command({
  summary: 'Export all feeds and folders as OPML',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    const { feeds, folders } = await list.run(context, {})
    const names = new Map(folders.map((folder) => [folder.id, folder.name]))
    // Feeds that moved are passed on with the address where they are now.
    const now = new Map(
      (
        await context.db.all<{ id: string; address: string }>(
          'SELECT id, fetch_url AS address FROM feeds WHERE fetch_url <> url',
          [],
        )
      ).map(({ id, address }) => [id, address]),
    )
    return {
      opml: writeOpml(
        feeds.map((feed) => ({
          url: now.get(feed.id) ?? feed.url,
          title: feed.title,
          siteUrl: feed.siteUrl ?? undefined,
          folder: feed.folderId ? names.get(feed.folderId) : undefined,
        })),
        new Date(context.now()),
      ),
    }
  },
})

const addFolder = command({
  summary: 'Create a folder for feeds',
  effect: 'write',
  input: z.object({ name: z.string().trim().min(1, 'Enter a name.').max(80) }),
  async run({ db, userId, now, changed }, { name }) {
    const id = newId(now())
    await db.run(
      `INSERT INTO folders (id, user_id, name, position, updated_at) VALUES (?, ?, ?,
        (SELECT ifnull(max(position), 0) + 1 FROM folders WHERE user_id = ?), ?)`,
      [id, userId, name, userId, now()],
    )
    changed('feeds')
    return { id }
  },
})

const updateFolder = command({
  summary: 'Rename a folder or change its options, such as the instructions for the AI',
  effect: 'write',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Enter a name.').max(80).optional(),
    options: folderOptions.optional(),
  }),
  async run({ db, userId, now, changed }, { id, name, options }) {
    await db.run(
      `UPDATE folders SET name = coalesce(?, name), options = json_patch(options, ?), updated_at = ? WHERE user_id = ? AND id = ?`,
      [name ?? null, JSON.stringify(options ?? {}), now(), userId, id],
    )
    changed('feeds')
  },
})

const sortFolders = command({
  summary: 'Change the order of the folders',
  effect: 'write',
  input: z.object({ ids: z.array(z.string()).max(500) }),
  async run({ db, userId, now, changed }, { ids }) {
    const statements: Statement[] = ids.map((id, index) => ({
      sql: 'UPDATE folders SET position = ?, updated_at = ? WHERE user_id = ? AND id = ?',
      params: [index, now(), userId, id],
    }))
    for (const part of chunk(statements)) await db.batch(part)
    changed('feeds')
  },
})

const removeFolder = command({
  summary: 'Delete a folder. Its feeds are kept.',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run({ db, userId, now, changed }, { id }) {
    await db.batch([
      {
        sql: 'UPDATE folders SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?',
        params: [now(), userId, id],
      },
      {
        // Only a little later, because nobody chose anything for these feeds. What another device did with them wins.
        sql: 'UPDATE subscriptions SET folder_id = NULL, folder_changed_at = folder_changed_at + 1 WHERE user_id = ? AND folder_id = ?',
        params: [userId, id],
      },
    ])
    changed('feeds')
  },
})

export const feedCommands = {
  'feeds.list': list,
  'feeds.find': find,
  'feeds.add': add,
  'feeds.update': update,
  'feeds.remove': remove,
  'feeds.replace': replace,
  'feeds.restore': restore,
  'feeds.refresh': refresh,
  'feeds.import': importOpml,
  'feeds.export': exportOpml,
  'packages.find': findPackages,
  'packages.follow': followPackages,
  'folders.add': addFolder,
  'folders.update': updateFolder,
  'folders.sort': sortFolders,
  'folders.remove': removeFolder,
}
