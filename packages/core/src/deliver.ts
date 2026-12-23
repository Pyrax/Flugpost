import { type FileLog, writeCarefully } from './careful.ts'
import { type Connection, readConnections } from './connectors/connections.ts'
import { connectorOf } from './connectors/index.ts'
import type { Connector, Item, Sends } from './connectors/types.ts'
import { type Context, UserError } from './context.ts'
import { first } from './db.ts'
import { isQuiet, pushOut } from './notices.ts'
import { articleItem, folderOf, summaryItem } from './saving.ts'
import { readSettings, type Settings } from './settings.ts'

const minute = 60_000
const day = 86_400_000

/** Anything that receives items on its own: a folder, the browsers of a person or a connection. */
interface Target {
  id: string
  wants: Partial<Sends>
  /** The messages that belong to it. */
  notices: Notice[]
  /** Nothing older is sent, so that a new connection does not start with hundreds of old bookmarks. */
  since: number
  /** Sends an item again after its note changed. */
  updates: boolean
  /** How often a failed item is tried before it is given up. */
  maxTries: number
  send(entry: Due): Promise<void>
}

type Notice = 'alert' | 'news' | 'summary'

interface Due {
  kind: 'article' | 'summary' | 'notice'
  id: string
  time: number
  tries: number
}

async function targetsOf(context: Context, settings: Settings): Promise<Target[]> {
  const { host, now } = context
  const { markdown, notifications } = settings
  const targets: Target[] = []
  if (markdown.folder && host.files) targets.push(folderTarget(context, settings))
  if (notifications.channels.includes('push') && host.sendPush)
    targets.push({
      id: 'push',
      wants: {},
      notices: notifications.enabled ? ['alert', 'summary', 'news'] : ['alert', 'summary'],
      since: now() - day,
      updates: false,
      maxTries: 4,
      send: ({ id }) => pushOut(context, id),
    })
  for (const connection of await readConnections(context)) {
    const connector = connectorOf(connection.connector)
    if (!connector || connector.isAvailable?.(context) === false) continue
    targets.push({
      id: connection.id,
      wants: connection.sends,
      notices: [
        ...(connection.sends.alerts ? (['alert'] as const) : []),
        ...(connection.sends.news ? (['news'] as const) : []),
      ],
      since: Math.max(connection.createdAt, now() - 30 * day),
      updates: connector.updates ?? false,
      maxTries: 8,
      send: async (entry) =>
        connector.send(context, connection.values, await itemOf(context, entry, settings)),
    })
  }
  return targets
}

function folderTarget(context: Context, settings: Settings): Target {
  const { markdown } = settings
  const { db, userId, host, now } = context
  const id = `folder:${markdown.folder}`
  const log: FileLog = {
    async find(item) {
      const row = await first<{ path: string | null; hash: string | null }>(
        db,
        'SELECT path, hash FROM deliveries WHERE user_id = ? AND target = ? AND item_id = ?',
        [userId, id, item],
      )
      return row?.path ? { path: row.path, hash: row.hash ?? '' } : undefined
    },
    keep: (item, path, hash) =>
      db.run(
        `INSERT INTO deliveries (user_id, target, item_id, path, hash, sent_at) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, target, item_id) DO UPDATE SET path = excluded.path, hash = excluded.hash`,
        [userId, id, item, path, hash, now()],
      ),
  }
  return {
    id,
    wants: { bookmarks: true, summaries: markdown.summaries },
    notices: [],
    since: 0,
    updates: true,
    maxTries: Number.POSITIVE_INFINITY, // A drive that is not plugged in comes back one day.
    async send({ kind, id: item }) {
      const { files } = host
      if (!files) return
      const { file } = await (kind === 'article' ? articleItem : summaryItem)(
        context,
        item,
        settings,
      )
      const folder = await folderOf(context, markdown.folder)
      await writeCarefully(
        {
          read: (path) => files.read(folder, path),
          write: (path, content) => files.write(folder, path, content),
        },
        log,
        file,
      )
    },
  }
}

/** What a target has not received yet, oldest first. A failed item comes back when its pause is over. */
function dueFor({ db, userId, now }: Context, target: Target, isQuiet: boolean): Promise<Due[]> {
  const { bookmarks, summaries } = target.wants
  const parts: string[] = []
  const params: (string | number)[] = []
  if (bookmarks) {
    parts.push(
      `SELECT 'article' AS kind, m.article_id AS id, m.saved_at AS time FROM marks m JOIN articles a ON a.id = m.article_id
        WHERE m.user_id = ? AND m.saved_at > ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`,
    )
    params.push(userId, target.since)
  }
  if (summaries) {
    parts.push(
      `SELECT 'summary', id, created_at FROM summaries WHERE user_id = ? AND created_at > ? AND deleted = 0 AND kind <> 'visit'`,
    )
    params.push(userId, target.since)
  }
  // Old news is no news. After a day without a connection, messages are dropped.
  if (target.notices.length > 0 && !isQuiet) {
    parts.push(
      `SELECT 'notice', id, created_at FROM notices WHERE user_id = ? AND created_at > ? AND status = 'new'
        AND kind IN (${target.notices.map((kind) => `'${kind}'`).join()})`,
    )
    params.push(userId, Math.max(target.since, now() - day))
  }
  if (parts.length === 0) return Promise.resolve([])
  return db.all<Due>(
    `SELECT x.kind, x.id, x.time, ifnull(d.tries, 0) AS tries FROM (${parts.join(' UNION ALL ')}) x
      LEFT JOIN deliveries d ON d.user_id = ? AND d.target = ? AND d.item_id = x.id
      WHERE d.item_id IS NULL OR (d.retry_at <= ?) ${target.updates ? 'OR d.version < x.time' : ''} ORDER BY x.time LIMIT 20`,
    [...params, userId, target.id, now()],
  )
}

export async function noticeItem(context: Context, id: string): Promise<Item> {
  const notice = await first<{
    kind: 'news' | 'alert' | 'summary'
    title: string
    body: string
    articleId: string | null
  }>(
    context.db,
    'SELECT kind, title, body, article_id AS articleId FROM notices WHERE user_id = ? AND id = ?',
    [context.userId, id],
  )
  if (!notice) throw new UserError('This message no longer exists.', 404)
  const { title, body, kind, articleId } = notice
  if (!articleId)
    return { id, kind: 'news', title, url: null, text: body, markdown: body, tags: [] }
  const { file: _, ...article } = await articleItem(context, articleId)
  // The name of the rule says why this came.
  return {
    ...article,
    id,
    kind: kind === 'alert' ? 'alert' : 'news',
    text: [body, article.text].filter(Boolean).join('\n'),
    tags: [body, ...article.tags].filter(Boolean),
  }
}

const itemOf = (context: Context, { kind, id }: Pick<Due, 'kind' | 'id'>, settings?: Settings) =>
  kind === 'article'
    ? articleItem(context, id, settings)
    : kind === 'summary'
      ? summaryItem(context, id, settings)
      : noticeItem(context, id)

/** Sends everything that is waiting. After a failure a target rests for a while, and nothing is lost meanwhile. */
export async function deliver(context: Context): Promise<void> {
  const settings = await readSettings(context.db, context.userId)
  const quiet = isQuiet(settings.notifications, settings.timeZone, context.now())
  const targets = await targetsOf(context, settings)
  await Promise.all(targets.map((target) => deliverTo(context, target, quiet)))
}

async function deliverTo(context: Context, target: Target, quiet: boolean): Promise<void> {
  const due = await dueFor(context, target, quiet)
  for (const entry of due) {
    try {
      await target.send(entry)
      await remember(context, target.id, entry)
    } catch (error) {
      if (!(error instanceof UserError)) console.error('Flugpost: a delivery failed.', error)
      const message = messageOf(error)
      const tries = entry.tries + 1
      const pause = Math.min(6 * 60, 2 ** tries) * minute
      const retryAt = tries < target.maxTries ? context.now() + pause : null
      await remember(context, target.id, entry, { message, tries, retryAt })
      context.changed('connections')
      return // The next ones would most likely fail for the same reason.
    }
  }
  if (due.length > 0) context.changed('connections')
}

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300)

/** Saves how it went. After the last try, an item is given up but still shown as failed. */
async function remember(
  { db, userId, now }: Context,
  target: string,
  { id, time: version }: Pick<Due, 'id' | 'time'>,
  problem?: { message: string; tries: number; retryAt: number | null },
): Promise<void> {
  await db.run(
    `INSERT INTO deliveries (user_id, target, item_id, version, sent_at, tries, retry_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, target, item_id) DO UPDATE SET version = excluded.version, sent_at = excluded.sent_at, tries = excluded.tries,
      retry_at = excluded.retry_at, error = excluded.error`,
    [
      userId,
      target,
      id,
      version,
      now(),
      problem?.tries ?? 0,
      problem?.retryAt ?? null,
      problem?.message ?? null,
    ],
  )
}

/** Sends one item because the person asked for it. Its failure is told at once and not tried again. */
export async function sendNow(
  context: Context,
  connection: Connection,
  item: Item,
  connector: Connector | undefined = connectorOf(connection.connector),
): Promise<void> {
  if (!connector) throw new UserError('This connection no longer works in this version.')
  await connector.send(context, connection.values, item)
  await remember(context, connection.id, { id: item.id, time: context.now() })
}

export interface DeliveryState {
  /** When something last arrived. */
  sentAt: number | null
  /** What went wrong since then, if anything did. */
  error: string | null
  /** How many are waiting for the next try, and how many were given up. */
  waiting: number
  lost: number
}

export async function stateOf(
  { db, userId, now }: Context,
  target: string,
): Promise<DeliveryState> {
  const row = await first<DeliveryState & { failedAt: number | null }>(
    db,
    `SELECT max(CASE WHEN error IS NULL THEN sent_at END) AS sentAt, max(CASE WHEN error IS NOT NULL THEN sent_at END) AS failedAt,
      ifnull(sum(error IS NOT NULL AND retry_at IS NOT NULL), 0) AS waiting,
      ifnull(sum(error IS NOT NULL AND retry_at IS NULL AND sent_at > ?), 0) AS lost FROM deliveries WHERE user_id = ? AND target = ?`,
    [now() - 7 * day, userId, target],
  )
  if (!row) return { sentAt: null, error: null, waiting: 0, lost: 0 }
  const { failedAt, sentAt, waiting, lost } = row
  const isBroken = failedAt !== null && failedAt > (sentAt ?? 0)
  const problem = isBroken
    ? await first<{ error: string }>(
        db,
        'SELECT error FROM deliveries WHERE user_id = ? AND target = ? AND error IS NOT NULL ORDER BY sent_at DESC LIMIT 1',
        [userId, target],
      )
    : undefined
  return { sentAt, waiting, lost, error: problem?.error ?? null }
}

export async function folderError(context: Context): Promise<string | undefined> {
  const { markdown } = await readSettings(context.db, context.userId)
  if (!markdown.folder) return undefined
  return (await stateOf(context, `folder:${markdown.folder}`)).error ?? undefined
}
