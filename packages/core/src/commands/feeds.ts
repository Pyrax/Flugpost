import { z } from 'zod'
import { isKept } from '../aside.ts'
import { syncIfDue } from '../connecting.ts'
import { excerpt } from '../content/text.ts'
import { type Context, command, UserError } from '../context.ts'
import { joinReadCounts, unreadCount } from '../counts.ts'
import { first, parameters, runAll, type Statement } from '../db.ts'
import { catalog } from '../feed/catalog.ts'
import { KeptOutError } from '../feed/challenge.ts'
import {
  completeUrl,
  discover,
  type FeedCandidate,
  findAt,
  isEmail,
  nothingAt,
} from '../feed/discover.ts'
import { everyday } from '../feed/everyday.ts'
import { isGone, tooFast } from '../feed/health.ts'
import { sourceOfShort } from '../feed/sources.ts'
import type { CatalogFeed } from '../feed/topics.ts'
import { isOnHome } from '../home.ts'
import { type Choice, readChoice } from '../mail/choice.ts'
import { movingMarks, type Replacing, replacingKey } from '../moving.ts'
import { applyMutes } from '../muting.ts'
import { shareNews } from '../newsfiles/index.ts'
import { movingNotes } from '../notes.ts'
import { holdAlerts, leaveOutSince } from '../notices.ts'
import { isHeldUp, signInFirst, troubleDuring } from '../online.ts'
import { readOpml, readOwnFeed, writeOpml } from '../opml.ts'
import { markOldRead } from '../readers.ts'
import { giveUp, refreshDue, refreshFeed } from '../refresh.ts'
import { readValue, writeValue } from '../settings.ts'
import { movedFeeds, type NewFeed, startCalmly, subscribe, subscribeAll } from '../subscribing.ts'
import type { FeedRow } from '../visits.ts'
import { changeOptions, type Folder, folderNamed, foldersNamed, shared } from './folders.ts'
import { assertOwn, placing, remove, restore, setAside, trace } from './leaving.ts'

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

export const feedOptions = shared.extend({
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
type FeedOptions = z.infer<typeof feedOptions>

const list = command({
  summary: 'List all feeds and folders with their unread counts, and how many alerts are new',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    const { db, userId, now } = context
    const [rows, folders, [counted]] = await Promise.all([
      db.all<FeedAnswer>(
        `SELECT f.id, f.url, f.site_url AS siteUrl, f.icon_url AS iconUrl, coalesce(s.title, f.title) AS title,
          s.folder_id AS folderId, s.group_id AS groupId, f.error, f.fetched_at AS fetchedAt,
          f.last_article_at AS lastArticleAt, s.options, f.mail, s.deleted AS isAside, f.failures,
          max(s.added_at, ifnull(f.first_at, 0)) AS addedAt,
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
          WHERE n.user_id = ? AND n.kind = 'alert' AND n.status = 'new' AND ifnull(m.muted, 0) = 0
          AND n.created_at NOT BETWEEN ? AND ?`,
        [userId, leaveOutSince(context), now()],
      ),
    ])
    const newest = Math.max(0, ...rows.map(({ fetchedAt }) => fetchedAt ?? 0))
    const isThere = new Set(folders.map(({ id }) => id))
    const all = rows.map(
      ({ failures, ...row }): Feed => ({
        ...row,
        isGone: isGone({ ...row, failures }, newest),
        isAside: row.isAside === 1,
        folderId: row.folderId && isThere.has(row.folderId) ? row.folderId : null,
        options: JSON.parse(row.options),
        mail: readChoice(row.mail),
      }),
    )
    // SQLite would put Ö behind Z.
    all.sort((a, b) => a.title.localeCompare(b.title))
    const feeds = all.filter(({ isAside }) => !isAside)
    const inside = Map.groupBy(feeds, ({ folderId }) => folderId)
    const unreadIn = (some: Feed[] = []) => some.reduce((sum, { unread }) => sum + unread, 0)
    return {
      feeds,
      aside: all.filter(({ isAside }) => isAside),
      folders: folders.map(
        (folder): Folder => ({
          ...folder,
          options: JSON.parse(folder.options),
          unread: unreadIn(inside.get(folder.id)),
        }),
      ),
      unread: unreadIn(feeds),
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
  async run(context, { url }): Promise<{ feeds: FeedCandidate[] }> {
    const { http } = context
    try {
      const source = sourceOfShort(url)
      if (!source && !completeUrl(url)) {
        const words = url.toLowerCase().split(/\s+/)
        const feeds = catalog.filter(({ title }) =>
          words.every((word) => title.toLowerCase().includes(word)),
        )
        // Many everyday ones are a part of an outlet, and someone who types "FAZ" does not mean "FAZ Reise".
        const isMeant = (feed: CatalogFeed) =>
          !everyday.includes(feed) || feed.title.toLowerCase() === words.join(' ')
        if (feeds.some(isMeant))
          return { feeds: feeds.slice(0, 8).map((feed) => ({ ...feed, description: feed.about })) }
        throw new UserError(
          isEmail(url) ? nothingAt(url) : `Flugpost does not know this name. ${howToAdd}`,
        )
      }
      const feeds = await (source ? findAt(source, url, http) : discover(url, http))
      const isDoubtful = feeds.every(({ isPage }) => isPage)
      if (isDoubtful && (await isHeldUp(context, completeUrl(url) ?? '')))
        throw new UserError(signInFirst)
      if (feeds.length > 0) return { feeds }
      throw new UserError(nothingAt(url))
    } catch (error) {
      if (error instanceof KeptOutError && (await isHeldUp(context, completeUrl(url) ?? '')))
        throw new UserError(signInFirst)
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
  run: (context, input) => follow(context, input),
})

interface Wanted {
  url: string
  folderId?: string | null
  folder?: string
  title?: string
  /** The feed in whose place it comes, see `replace`. */
  replaces?: string
}

async function follow(context: Context, input: Wanted): Promise<{ id: string; isNew: boolean }> {
  let target = { url: input.url, title: input.title, siteUrl: undefined as string | undefined }
  const known = await first<{ url: string }>(context.db, 'SELECT url FROM feeds WHERE url = ?', [
    completeUrl(input.url) ?? '',
  ])
  if (!known) {
    const [best] = (await find.run(context, { url: input.url })).feeds as [FeedCandidate]
    target = { url: best.url, title: input.title ?? best.title, siteUrl: best.siteUrl }
  }
  const name = input.title ?? catalog.find((feed) => feed.url === target.url)?.title
  const { folderId, replaces } = input
  const { id, isNew } = await subscribe(context, { ...target, name, folderId, replaces })
  await firstVisit(context, id)
  if (isNew) await markOldRead(context, id, context.userId)
  if (isNew && input.folder) await move.run(context, { ids: [id], folder: input.folder })
  // On a server, others may have followed it for long.
  else if (isNew) await applyMutes(context)
  context.changed('feeds', 'articles')
  return { id, isNew }
}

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
    options: feedOptions.optional().describe('Set a value to null to remove it'),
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
    if (folderId !== undefined) {
      await applyMutes(context)
      changed('lists')
    }
    changed('feeds')
    // An open email shows at once what is allowed now.
    if (options?.outside !== undefined || options?.pictures !== undefined) changed('articles')
  },
})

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
    changed('feeds', 'lists')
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
    const { id, isNew } = await follow(context, {
      url: input.url,
      folderId: old.folder_id,
      replaces: input.id,
    })
    if (id === input.id)
      throw new UserError('This address leads to the same feed as before. Nothing was changed.')
    const next = await first<{ title: string; error: string | null }>(
      db,
      `SELECT coalesce(s.title, f.title) AS title, f.error FROM feeds f
        JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? WHERE f.id = ?`,
      [userId, id],
    )
    // It is also there when the app was closed in the middle of this. Then it goes on.
    const begun = isNew ? undefined : await readValue<Replacing | null>(db, userId, replacingKey)
    if (!isNew && !(begun?.from === input.id && begun.to === id))
      throw new UserError(`${next?.title} is behind this address and in your list already.`)
    if (next?.error) {
      await remove.run(context, { id })
      throw new UserError(`The feed at this address could not be loaded: ${next.error}`)
    }
    const time = now()
    // All in one go, so that nothing is in both places or in none when the app is closed now.
    await db.batch([
      {
        sql: `UPDATE subscriptions SET title = coalesce(?, title), folder_id = ?, options = ?, updated_at = ?,
          title_changed_at = ?, folder_changed_at = ?, options_changed_at = ? WHERE user_id = ? AND feed_id = ?`,
        params: [old.title, old.folder_id, old.options, time, time, time, time, userId, id],
      },
      ...(await movedMarks(context, input.id, id)),
      // Filters and alerts for this feed go along.
      {
        sql: 'UPDATE rules SET spec = replace(spec, ?, ?), updated_at = ? WHERE user_id = ? AND deleted = 0 AND instr(spec, ?) > 0',
        params: [
          JSON.stringify(input.id),
          JSON.stringify(id),
          time,
          userId,
          JSON.stringify(input.id),
        ],
      },
      placing(context, input.id, {}),
      writeValue(userId, replacingKey, null, time),
    ])
    await applyMutes(context)
    context.changed('feeds', 'articles', 'rules', 'lists')
    return { id }
  },
})

interface Known {
  id: string
  guid: string
  url: string | null
}

/** Articles by their links. In some feeds, many of them lead to the same page, and then a link says nothing. */
const byLink = (articles: Known[]) =>
  new Map(
    [...Map.groupBy(articles, ({ url }) => url)].flatMap(([url, [one, other]]) =>
      url && one && !other ? [[url, one]] : [],
    ),
  )

/**
 * The same articles come with the new address again. What a person read, saved and wrote moves over to them. No two go
 * to the same one, because then two bookmarks would become one.
 */
async function movedMarks({ db, userId, now }: Context, from: string, to: string) {
  const [old = [], fresh = []] = await Promise.all(
    [from, to].map((id) =>
      db.all<Known>('SELECT id, guid, url FROM articles WHERE feed_id = ?', [id]),
    ),
  )
  const guids = new Set(old.map(({ guid }) => guid))
  const byGuid = new Map(fresh.map((article) => [article.guid, article]))
  const [links, newLinks] = [byLink(old), byLink(fresh.filter(({ guid }) => !guids.has(guid)))]
  const pairs = old.flatMap(({ id, guid, url }) => {
    const next = byGuid.get(guid) ?? (url && links.has(url) ? newLinks.get(url) : undefined)
    return next ? [[id, next.id]] : []
  })
  const time = now()
  return [...movingMarks(userId, pairs, time), ...(await movingNotes(db, userId, pairs, time))]
}

/** How many articles a person got since then. A rule may have hidden some, and on a server others have their own feeds. */
async function countNew(
  { db, userId }: Context,
  since: number,
  { id, onHome }: { id?: string; onHome?: boolean },
): Promise<number> {
  const row = await first<{ count: number }>(
    db,
    `SELECT count(*) AS count FROM articles a
      JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
      WHERE a.fetched_at >= ? AND ifnull(m.muted, 0) = 0 ${id ? 'AND a.feed_id = ?' : ''}
        ${onHome ? `AND ${isOnHome('s.feed_id', '?')}` : ''}`,
    [userId, since, ...(id ? [id] : []), ...(onHome ? [userId] : [])],
  )
  return row?.count ?? 0
}

const refresh = command({
  summary: 'Check feeds for new articles now',
  effect: 'write',
  input: z.object({
    id: z.string().optional().describe('One feed. Leave out to check all feeds.'),
    onHome: z.boolean().optional().describe('True counts only what the front page shows'),
  }),
  async run(context, { id, onHome }) {
    const { db, userId } = context
    const start = context.now()
    // What was read on another device belongs to the news too.
    const syncing = id ? undefined : syncIfDue(context, 10_000)
    if (syncing) void holdAlerts(context, syncing).catch(() => {})
    // Most of the news of a browser come from another device.
    const share = async () => {
      if (context.host.kind !== 'browser') return 0
      await syncing?.catch(() => {})
      return shareNews(context, true).catch(() => 0)
    }
    const broken = () =>
      db.all<{ id: string; title: string; error: string }>(
        `SELECT f.id, coalesce(s.title, f.title) AS title, f.error FROM feeds f
          JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
          WHERE f.error IS NOT NULL ${id ? 'AND f.id = ?' : ''} ORDER BY title COLLATE NOCASE`,
        id ? [userId, id] : [userId],
      )
    const wait = async (visits: Promise<number>) => {
      // One that rests was not asked, and says nothing about the network.
      const hasFailed = async () => (await broken()).some(({ error }) => error !== tooFast)
      const trouble = await troubleDuring(context, visits, hasFailed)
      if (trouble) giveUp(context)
      // Without a network nobody waits until each website has failed. The visits go on, and may still bring something.
      const isWorthIt = trouble || (await visits) > 0
      const added = isWorthIt ? await countNew(context, start, { id, onHome }) : 0
      return { added, broken: await broken(), trouble }
    }
    if (id) {
      const feed = await first<FeedRow>(
        db,
        `SELECT f.* FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
          WHERE f.id = ?`,
        [userId, id],
      )
      const visit = feed ? refreshFeed(context, feed) : Promise.resolve(0)
      return wait(visit.then(async (added) => added + (await share())))
    }
    // Feeds checked in the last two minutes are left alone, so pressing the button twice does no harm. One that failed
    // is tried at once, because someone may just have repaired it. A website that asked us to slow down gets its rest.
    await context.db.run(
      `UPDATE feeds SET next_fetch_at = 0 WHERE (ifnull(fetched_at, 0) < ? OR error IS NOT NULL)
        AND (ifnull(rest_until, 0) < ? OR ifnull(error, ?) <> ?)
        AND id IN (SELECT feed_id FROM subscriptions WHERE user_id = ? AND deleted = 0)`,
      [context.now() - 120_000, context.now(), tooFast, tooFast, context.userId],
    )
    const visits = refreshDue(context, context.host.visitsAtOnce ?? 500, (done, total) =>
      context.emit({ type: 'refresh', done, total, userId }),
    )
    return wait(visits.then(async (added) => added + (await share())))
  },
})

const opmlFile = z.object({
  opml: z.string().max(5_000_000, 'This file is too large for a list of feeds.'),
})

function feedsIn(opml: string): ReturnType<typeof readOpml> {
  for (const read of [readOpml, readOwnFeed])
    try {
      const feeds = read(opml)
      if (feeds.length > 0) return feeds
    } catch {}
  throw new UserError(
    'This file has no list of feeds. Export your feeds in the other reader, and choose the file that ends in .opml or .xml.',
  )
}

const countOpml = command({
  summary: 'Count the feeds and folders in an OPML file, without adding any',
  effect: 'read',
  access: 'person',
  input: opmlFile,
  async run(_, { opml }) {
    const feeds = feedsIn(opml)
    const folders = new Set(feeds.flatMap(({ folder }) => folder?.toLowerCase() ?? []))
    return { feeds: feeds.length, folders: folders.size }
  },
})

const importOpml = command({
  summary: 'Import feeds and folders from an OPML file, the format every feed reader can export',
  effect: 'write',
  opens: 'opml',
  input: opmlFile,
  async run(context, { opml }) {
    const feeds = feedsIn(opml)
    const here = await list.run(context, {})
    const moved = await movedFeeds(context)
    const known = new Map(
      [...here.feeds, ...here.aside].flatMap((feed) =>
        [moved.get(feed.id) ?? feed.url, feed.url].map((url) => [url, feed]),
      ),
    )
    // One in a folder stays where the person put it.
    const loose = feeds.filter(({ url }) => !known.get(url)?.folderId)
    const folders = await foldersNamed(
      context,
      loose.flatMap(({ folder }) => folder ?? []),
    )
    const wanted: NewFeed[] = []
    const placed: Statement[] = []
    for (const { title, folder, ...feed } of loose) {
      const old = known.get(feed.url)
      const place = (folder && folders.get(folder.toLowerCase())) || null
      if (!old) wanted.push({ ...feed, title, name: title, folderId: place })
      // The folder of the old reader is better than none.
      else if (place)
        placed.push({
          sql: `UPDATE subscriptions SET folder_id = ?, folder_changed_at = ? WHERE user_id = ? AND feed_id = ?
            AND folder_id IS NULL AND group_id IS NULL`,
          params: [place, context.now(), context.userId, old.id],
        })
    }
    await runAll(context.db, placed)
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
  'feeds.count': countOpml,
  'feeds.import': importOpml,
  'feeds.export': exportOpml,
}
