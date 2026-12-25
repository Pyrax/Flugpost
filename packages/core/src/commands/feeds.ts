import { z } from 'zod'
import { isKept } from '../aside.ts'
import { syncIfDue } from '../connecting.ts'
import { excerpt } from '../content/text.ts'
import { type Context, command, UserError } from '../context.ts'
import { joinReadCounts, unreadCount } from '../counts.ts'
import { first, type Put, parameters, runAll, type Statement } from '../db.ts'
import { catalog } from '../feed/catalog.ts'
import { completeUrl, discover, type FeedCandidate, findAt } from '../feed/discover.ts'
import { isGone, tooFast } from '../feed/health.ts'
import { sourceOfShort } from '../feed/sources.ts'
import { newId } from '../id.ts'
import { type Choice, readChoice } from '../mail/choice.ts'
import { applyMutes } from '../muting.ts'
import { readOpml, writeOpml } from '../opml.ts'
import { markOldRead } from '../readers.ts'
import { type FeedRow, refreshDue, refreshFeed } from '../refresh.ts'
import { aiChoices } from '../settings.ts'
import { movedFeeds, type NewFeed, startCalmly, subscribe, subscribeAll } from '../subscribing.ts'
import { assertOwn, remove, restore, setAside, trace } from './leaving.ts'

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
  /** The feed or its website no longer exists, as far as one can tell. */
  isGone: boolean
  /** Not visited or listed until the person brings it back. */
  isAside: boolean
  addedAt: number
  fetchedAt: number | null
  lastArticleAt: number | null
  options: FeedOptions
  /** Which emails of which mailbox it consists of. */
  mail?: Choice
}

type FeedAnswer = Omit<Feed, 'options' | 'isGone' | 'isAside' | 'mail'> & {
  options: string
  mail: string | null
  isAside: number
  failures: number
}

export interface Folder {
  id: string
  name: string
  unread: number
  options: FolderOptions
}

const shared = z.object({
  notify: z.boolean().optional().describe('False leaves this feed or folder out of notifications'),
  ai: aiChoices
    .optional()
    .describe('What AI does here. Leave a value out to use the general setting.'),
})

const folderOptions = shared.extend({
  home: z
    .boolean()
    .optional()
    .describe('True gives this folder a section of its own on the front page'),
})
type FolderOptions = z.infer<typeof folderOptions>

const options = shared.extend({
  fullText: z
    .boolean()
    .optional()
    .describe('Load full articles from the website when they are opened'),
  keep: z
    .boolean()
    .optional()
    .describe('True when the person wants to keep a feed that they hardly open. Ends the advice.'),
  outside: z
    .boolean()
    .optional()
    .describe('True lets AI, plugins and connected services have the emails of this feed'),
  pictures: z.boolean().optional().describe('True loads the pictures in emails without asking'),
})
type FeedOptions = z.infer<typeof options>

/** Two folders that differ only in this way would be a mistake. */
export const isSameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()

const list = command({
  summary: 'List all feeds and folders with their unread counts, and how many alerts are new',
  effect: 'read',
  input: z.object({}),
  async run({ db, userId }) {
    const [rows, folders, [counted]] = await Promise.all([
      db.all<FeedAnswer>(
        `SELECT f.id, f.url, f.site_url AS siteUrl, f.icon_url AS iconUrl, coalesce(s.title, f.title) AS title,
          s.folder_id AS folderId, s.group_id AS groupId, f.error, f.fetched_at AS fetchedAt,
          f.last_article_at AS lastArticleAt, s.options, f.mail, s.deleted AS isAside, f.failures, s.added_at AS addedAt,
          iif(s.deleted = 0, ${unreadCount}, 0) AS unread
          FROM subscriptions s JOIN feeds f ON f.id = s.feed_id ${joinReadCounts} WHERE s.user_id = ? AND ${isKept('s')}`,
        [userId],
      ),
      db.all<{ id: string; name: string; options: string }>(
        'SELECT id, name, options FROM folders WHERE user_id = ? AND deleted = 0 ORDER BY position, name COLLATE NOCASE',
        [userId],
      ),
      db.all<{ alerts: number }>(
        `SELECT count(DISTINCT n.article_id) AS alerts FROM notices n JOIN articles a ON a.id = n.article_id
          JOIN subscriptions s ON s.user_id = n.user_id AND s.feed_id = a.feed_id AND s.deleted = 0
          LEFT JOIN marks m ON m.user_id = n.user_id AND m.article_id = a.id
          WHERE n.user_id = ? AND n.kind = 'alert' AND n.status = 'new' AND ifnull(m.muted, 0) = 0`,
        [userId],
      ),
    ])
    const known = new Set(folders.map((folder) => folder.id))
    const newest = Math.max(0, ...rows.map(({ fetchedAt }) => fetchedAt ?? 0))
    const all = rows.map(({ failures, ...row }): Feed => {
      return {
        ...row,
        isGone: isGone({ ...row, failures }, newest),
        isAside: row.isAside === 1,
        folderId: row.folderId && known.has(row.folderId) ? row.folderId : null,
        options: JSON.parse(row.options),
        mail: readChoice(row.mail),
      }
    })
    // SQLite would put Ö behind Z.
    all.sort((a, b) => a.title.localeCompare(b.title))
    const feeds = all.filter(({ isAside }) => !isAside)
    return {
      feeds,
      aside: all.filter(({ isAside }) => isAside),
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
      alerts: counted?.alerts ?? 0,
    }
  },
})

const howToAdd = 'Enter the address of a website or feed, such as example.com.'
/** An import may have made longer ones than a person can type. */
const folderName = z.string().trim().max(500)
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
      if (!source && !completeUrl(url)) {
        const words = url.toLowerCase().split(/\s+/)
        const feeds = catalog.filter(({ title }) =>
          words.every((word) => title.toLowerCase().includes(word)),
        )
        if (feeds.length > 0)
          return { feeds: feeds.slice(0, 8).map((feed) => ({ ...feed, description: feed.about })) }
        throw new UserError(`No outlet of this name is in the list. ${howToAdd}`)
      }
      const feeds = await (source ? findAt(source, url, http) : discover(url, http))
      if (feeds.length > 0) return { feeds }
      throw new UserError(
        `No articles were found at ${url}. Check the spelling, or try the name of the website.`,
      )
    } catch (error) {
      if (error instanceof UserError) throw error
      throw new UserError(
        'This website could not be reached. Check the address and your connection.',
      )
    }
  },
})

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
    folder: folderName
      .optional()
      .describe('Or the name of a folder. A new one is made. A feed that is in the list stays.'),
    // The app sends the title of the publisher, which can have any length.
    title: z
      .string()
      .transform((title) => excerpt(title, 199))
      .optional(),
  }),
  async run(context, input) {
    let target = { url: input.url, title: input.title, siteUrl: undefined as string | undefined }
    const known = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE url = ?', [
      completeUrl(input.url) ?? '',
    ])
    if (!known) {
      const [best] = (await find.run(context, { url: input.url })).feeds as [FeedCandidate]
      target = { url: best.url, title: input.title ?? best.title, siteUrl: best.siteUrl }
    }
    const name = input.title ?? catalog.find((feed) => feed.url === target.url)?.title
    const { id, isNew } = await subscribe(context, { ...target, name, folderId: input.folderId })
    await firstVisit(context, id)
    if (isNew) await markOldRead(context, id, context.userId)
    if (isNew && input.folder) await move.run(context, { ids: [id], folder: input.folder })
    // On a server, others may have followed it for long.
    else if (isNew) await applyMutes(context)
    context.changed('feeds', 'articles')
    return { id, isNew }
  },
})

const changeOptions = (options: object, time: number, put: Put) =>
  `options = json_patch(options, ${put(JSON.stringify(options))}), options_changed_at = ${put(time)}`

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
  async run(context, { id, title, folderId, options }) {
    const { db, userId, now, changed } = context
    const time = now()
    const { params, put } = parameters()
    const sets = [
      title !== undefined && `title = ${put(title || null)}, title_changed_at = ${put(time)}`,
      folderId !== undefined && `folder_id = ${put(folderId)}, folder_changed_at = ${put(time)}`,
      options !== undefined && changeOptions(options, time, put),
    ].filter(Boolean)
    if (sets.length === 0) return
    await db.run(
      `UPDATE subscriptions SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ? AND feed_id = ?`,
      [...params, time, userId, id],
    )
    if (folderId !== undefined) await applyMutes(context)
    changed('feeds')
    // An open email shows at once what is allowed now.
    if (options?.outside !== undefined || options?.pictures !== undefined) changed('articles')
  },
})

const findFolder = async ({ db, userId }: Context, name: string) =>
  (
    await db.all<{ id: string; name: string }>(
      'SELECT id, name FROM folders WHERE user_id = ? AND deleted = 0 ORDER BY position',
      [userId],
    )
  ).find((folder) => isSameName(folder.name, name))

/** The folder with this name, which is made if there is none yet. */
export async function folderNamed(context: Context, name: string): Promise<string> {
  const folder = await findFolder(context, name)
  return folder?.id ?? (await addFolder.run(context, { name })).id
}

const move = command({
  summary:
    'Move any number of feeds to a folder by its name. A new name makes a new folder, an empty one takes the feeds out of theirs.',
  effect: 'write',
  input: z.object({
    ids: z.array(z.string()).min(1).max(1000),
    folder: folderName.describe('Its name, new or not. Empty for no folder.'),
  }),
  async run(context, { ids, folder }) {
    const { db, userId, now, changed } = context
    const folderId = folder ? await folderNamed(context, folder) : null
    await db.run(
      `UPDATE subscriptions SET folder_id = ?, folder_changed_at = ?, updated_at = ?
        WHERE user_id = ? AND feed_id IN (SELECT value FROM json_each(?))`,
      [folderId, now(), now(), userId, JSON.stringify(ids)],
    )
    await applyMutes(context)
    changed('feeds')
    return { folderId }
  },
})

const replace = command({
  summary:
    'Replace a feed by the one at another address, for one that has moved. Name, folder, options and what was read stay.',
  effect: 'danger',
  opens: 'url',
  input: z.object({ id: z.string(), url: website }),
  check: (context, { id }) => assertOwn(context, id),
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
      { sql: 'DELETE FROM marks WHERE user_id = ? AND article_id = ?', params: [userId, next] },
      {
        sql: `INSERT INTO marks (user_id, article_id, read, bookmarked_at, muted, opened_at, seconds, note, saved_at, updated_at,
          bookmark_changed_at, note_changed_at) SELECT user_id, ?, read, bookmarked_at, muted, opened_at, seconds, note, saved_at,
          max(?, updated_at + 1), ? * (bookmarked_at IS NOT NULL), ? * (note IS NOT NULL) FROM marks WHERE user_id = ? AND article_id = ?`,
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
  await runAll(db, statements)
}

/** How many articles a person got since then. A rule may have hidden some, and on a server others have their own feeds. */
async function countNew({ db, userId }: Context, since: number, feed?: string): Promise<number> {
  const row = await first<{ count: number }>(
    db,
    `SELECT count(*) AS count FROM articles a
      JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      WHERE a.fetched_at >= ? AND ifnull(m.muted, 0) = 0 ${feed ? 'AND a.feed_id = ?' : ''}`,
    [userId, since, ...(feed ? [feed] : [])],
  )
  return row?.count ?? 0
}

const refresh = command({
  summary: 'Check feeds for new articles now',
  effect: 'write',
  input: z.object({
    id: z.string().optional().describe('One feed. Leave out to check all feeds.'),
  }),
  async run(context, { id }) {
    const { db, userId } = context
    const start = context.now()
    // What was read on another device belongs to the news too.
    if (!id) void syncIfDue(context, 10_000).catch(() => {})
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
      const added = feed ? await refreshFeed(context, feed) : 0
      return { added: added && (await countNew(context, start, id)), broken: await broken() }
    }
    // Feeds checked in the last two minutes are left alone, so pressing the button twice does no harm. One that failed
    // is tried at once, because someone may just have repaired it. A website that asked us to slow down gets its rest.
    await context.db.run(
      `UPDATE feeds SET next_fetch_at = 0 WHERE (ifnull(fetched_at, 0) < ? OR error IS NOT NULL)
        AND (ifnull(rest_until, 0) < ? OR ifnull(error, ?) <> ?)
        AND id IN (SELECT feed_id FROM subscriptions WHERE user_id = ? AND deleted = 0)`,
      [context.now() - 120_000, context.now(), tooFast, tooFast, context.userId],
    )
    const added = await refreshDue(context, context.host.visitsAtOnce ?? 500, (done, total) =>
      context.emit({ type: 'refresh', done, total, userId }),
    )
    return { added: added && (await countNew(context, start)), broken: await broken() }
  },
})

const importOpml = command({
  summary: 'Import feeds and folders from an OPML file, the format every feed reader can export',
  effect: 'write',
  opens: 'opml',
  input: z.object({ opml: z.string().max(5_000_000) }),
  async run(context, { opml }) {
    let feeds: ReturnType<typeof readOpml> = []
    try {
      feeds = readOpml(opml)
    } catch {}
    if (feeds.length === 0)
      throw new UserError(
        'This file has no list of feeds. Export your feeds in the other reader, and choose the file that ends in .opml or .xml.',
      )
    const here = await list.run(context, {})
    const folders = new Map(here.folders.map((folder) => [folder.name.toLowerCase(), folder.id]))
    const moved = await movedFeeds(context)
    const known = new Map(
      [...here.feeds, ...here.aside].flatMap((feed) =>
        [moved.get(feed.id) ?? feed.url, feed.url].map((url) => [url, feed]),
      ),
    )
    const wanted: NewFeed[] = []
    for (const { title, folder, ...feed } of feeds) {
      const old = known.get(feed.url)
      if (old?.folderId) continue // It stays where the person put it.
      const name = folder?.toLowerCase()
      if (folder && name && !folders.has(name))
        folders.set(name, (await addFolder.run(context, { name: folder })).id)
      const place = (name && folders.get(name)) || null
      if (!old) wanted.push({ ...feed, title, name: title, folderId: place })
      // The folder of the old reader is better than none.
      else if (place)
        await context.db.run(
          `UPDATE subscriptions SET folder_id = ?, folder_changed_at = ? WHERE user_id = ? AND feed_id = ?
            AND folder_id IS NULL AND group_id IS NULL`,
          [place, context.now(), context.userId, old.id],
        )
    }
    const added = await subscribeAll(context, wanted)
    await startCalmly(context, added)
    context.changed('feeds')
    return { added: added.length, skipped: feeds.length - added.length }
  },
})

const exportOpml = command({
  summary: 'Export all feeds and folders as OPML',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    const { feeds: all, folders } = await list.run(context, {})
    // Nobody else can open a mailbox by its address.
    const feeds = all.filter(({ mail }) => !mail)
    if (feeds.length === 0) throw new UserError('There is no feed that another reader could use.')
    const names = new Map(folders.map((folder) => [folder.id, folder.name]))
    // Feeds that moved are passed on with the address where they are now.
    const moved = await movedFeeds(context)
    return {
      opml: writeOpml(
        feeds.map((feed) => ({
          url: moved.get(feed.id) ?? feed.url,
          title: feed.title,
          siteUrl: feed.siteUrl ?? undefined,
          folder: feed.folderId ? names.get(feed.folderId) : undefined,
        })),
        new Date(context.now()),
      ),
    }
  },
})

const nameIsTaken = 'You already have a folder with this name.'

const addFolder = command({
  summary: 'Create an empty folder for feeds',
  effect: 'write',
  input: z.object({ name: z.string().trim().min(1, 'Enter a name.').max(80) }),
  async run(context, { name }) {
    const { db, userId, now, changed } = context
    if (await findFolder(context, name)) throw new UserError(nameIsTaken)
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
  async run(context, { id, name, options }) {
    const { db, userId, now, changed } = context
    const same = name && (await findFolder(context, name))
    if (same && same.id !== id) throw new UserError(nameIsTaken)
    const time = now()
    const { params, put } = parameters()
    const sets = [
      name !== undefined && `name = ${put(name)}, name_changed_at = ${put(time)}`,
      options !== undefined && changeOptions(options, time, put),
    ].filter(Boolean)
    if (sets.length === 0) return
    await db.run(
      `UPDATE folders SET ${sets.join(', ')}, updated_at = ? WHERE user_id = ? AND id = ?`,
      [...params, time, userId, id],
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
      sql: 'UPDATE folders SET position = ?, position_changed_at = ? WHERE user_id = ? AND id = ?',
      params: [index, now(), userId, id],
    }))
    await runAll(db, statements)
    changed('feeds')
  },
})

const removeFolder = command({
  summary: 'Delete a folder. Its feeds are kept.',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId, now, changed } = context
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
    await applyMutes(context)
    changed('feeds')
  },
})

export const feedCommands = {
  'feeds.list': list,
  'feeds.find': find,
  'feeds.add': add,
  'feeds.update': update,
  'feeds.move': move,
  'feeds.remove': remove,
  'feeds.replace': replace,
  'feeds.setAside': setAside,
  'feeds.trace': trace,
  'feeds.restore': restore,
  'feeds.refresh': refresh,
  'feeds.import': importOpml,
  'feeds.export': exportOpml,
  'folders.add': addFolder,
  'folders.update': updateFolder,
  'folders.sort': sortFolders,
  'folders.remove': removeFolder,
}
