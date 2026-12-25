import { type FileLog, writeCarefully } from './careful.ts'
import { type Connection, readConnections } from './connectors/connections.ts'
import { connectorOf } from './connectors/index.ts'
import { deliveryOf } from './connectors/repeats.ts'
import { forPreviews } from './connectors/texts.ts'
import {
  type Connector,
  type Item,
  isLoud,
  type OutgoingItem,
  savesLinks,
  showsPreviews,
  takesLateNotes,
  takesOf,
} from './connectors/types.ts'
import { type Context, UserError } from './context.ts'
import { first, type Statement } from './db.ts'
import { hashId, newId } from './id.ts'
import { mayAnnounce, mayLeave, mayTell, saysOutside } from './mail/privacy.ts'
import { phonesOf, pushToBrowsers, pushToPhone } from './push.ts'
import { isHeld } from './quiet.ts'
import { articleItem, folderOf, summaryItem } from './saving.ts'
import { readSettings, type Settings } from './settings.ts'
import { inTurn } from './turns.ts'

const minute = 60_000
const day = 86_400_000

/** Anything that receives items on its own: a folder, the browsers of a person or a connection. */
interface Target {
  id: string
  /** What it gets, and from when on, so that a new connection does not start with hundreds of old bookmarks. */
  parts: Part[]
  /** What it gets again after a change: an article with another note, or a summary that an AI wrote in place of a list. */
  updates: Due['kind'][]
  /** Rings or lights up, so it waits during quiet hours. */
  isLoud: boolean
  /** Where it is, when it is not where the person last opened this server. */
  timeZone?: string
  /** How often a failed item is tried before it is given up. */
  maxTries: number
  send(entry: Due): Promise<void>
  /** Whether it asked a website for a whole article. */
  hasAsked?(): boolean
}

type NoticeKind = 'alert' | 'news' | 'summary'

interface Part {
  what: 'bookmarks' | 'summaries' | NoticeKind
  since: number
  /** Leaves out what was already seen in the app. */
  isUnseen?: boolean
}

interface Due {
  kind: 'article' | 'summary' | 'notice'
  id: string
  time: number
  tries: number
  /** True when it arrived once and something changed since. */
  isAgain: number
  /** True when the last try failed. It may have arrived all the same, and only the answer got lost. */
  hasFailed: number
  /** True when only some of the services behind Apprise got it the last time. */
  wasPartial: number
}

const phoneMark = 'phone:'
const isPhone = (target: string) => target.startsWith(phoneMark)

async function targetsOf(context: Context, settings: Settings): Promise<Target[]> {
  const { host, now } = context
  const { markdown, notifications } = settings
  const targets: Target[] = []
  if (markdown.folder && host.files) targets.push(folderTarget(context, settings))
  const kinds: NoticeKind[] = ['alert', 'summary']
  const pushed = (kinds: NoticeKind[], since = now() - day) => ({
    parts: kinds.map((what) => ({ what, since, isUnseen: true })),
    updates: [],
    isLoud: true,
  })
  if (notifications.channels.includes('push') && host.sendPush)
    targets.push({
      id: 'push',
      ...pushed(notifications.enabled ? [...kinds, 'news'] : kinds),
      maxTries: 4,
      send: ({ id }) => pushToBrowsers(context, id),
    })
  for (const phone of await phonesOf(context))
    targets.push({
      id: phoneMark + phone.session,
      // It counts new articles itself. If both did, some would be told twice or never.
      ...pushed(kinds, Math.max(phone.at - 1, now() - day)),
      timeZone: phone.timeZone,
      maxTries: Number.POSITIVE_INFINITY, // After a day, a notice is given up anyway.
      send: ({ id }) => pushToPhone(context, phone, id),
    })
  for (const connection of await readConnections(context)) {
    const connector = connectorOf(connection.connector)
    if (!connector || connector.isAvailable?.(context) === false) continue
    targets.push({
      id: connection.id,
      parts: takesOf(connector)
        .filter((what) => connection.sends[what])
        .map((what) => ({
          what: what === 'alerts' ? 'alert' : what,
          since: Math.max(connection.since?.[what] ?? connection.createdAt, now() - 30 * day),
        })),
      updates: takesLateNotes(connector) ? ['article'] : [],
      isLoud: isLoud(connector),
      maxTries: 60, // With pauses of up to six hours, that is two weeks.
      async send(entry) {
        const item = await itemOf(context, entry, settings)
        if (item.url || !savesLinks(connector))
          await sendItem(context, connection, connector, item, entry)
      },
    })
  }
  return targets
}

async function sendItem(
  context: Context,
  { id, values }: Connection,
  connector: Connector,
  whole: Item,
  entry?: Due,
): Promise<void> {
  const log = logOf(context, id)
  const isAgain = Boolean(entry?.isAgain)
  const item = showsPreviews(connector) ? forPreviews(whole) : whole
  // An older version sent it without keeping its id. Sent as a change, it would be there twice.
  if (isAgain && connector.addsTwice && !(await log.find(item.id))) return
  const { note } = item
  const hash = note ? hashId(note) : ''
  // What a person sends themselves may be there twice, so it never has the same id. Nor has a note that was changed back.
  const delivery = deliveryOf(
    id,
    entry ? `${item.id} ${isAgain && entry.time} ${hash}` : newId(context.now()),
  )
  const send = async (content: Item) => {
    const outgoing = { ...content, delivery }
    if (entry?.hasFailed) {
      // A later note is the text itself there, and an older one has the same title.
      if (await isThere(context, connector, values, { ...outgoing, note }, log)) return
    } else if (entry && connector.find) {
      // When Flugpost is closed in the middle of it, this is all that it knows afterwards.
      const problem = {
        message: 'There is no answer yet.',
        tries: entry.tries,
        retryAt: context.now(),
      }
      await remember(context, id, entry, problem)
    }
    await connector.send(context, values, outgoing, log)
  }
  if (connector.updates || connector.group !== 'notes' || item.kind !== 'article') return send(item)
  // Where nothing can be changed later, a new note is sent on its own.
  if (!isAgain) await send(item)
  else if (note && (await log.find(item.id))?.hash !== hash) await send(noteItem(item, note))
  await log.keep(item.id, '', hash)
}

/**
 * Whether an earlier try arrived although it failed here. A search that fails says nothing: rather twice than never.
 */
async function isThere(
  context: Context,
  { find, updates }: Connector,
  values: Connection['values'],
  item: OutgoingItem,
  log: FileLog,
): Promise<boolean> {
  // With an id, it is changed and not added.
  if (!find || (updates && (await log.find(item.id)))) return false
  const found = await find(context, values, item).catch(() => undefined)
  if (!found || !updates) return Boolean(found)
  await log.keep(item.id, String(found), '')
  // It can have arrived without the note, and now that its id is known, sending it only changes that.
  return !item.note
}

const noteItem = ({ file: _, ...item }: Item, note: string): Item => ({
  ...item,
  title: `Note: ${item.title}`,
  note: undefined,
  text: note,
  markdown: note,
  image: undefined,
})

/** What a place knows about an item, such as the name of its file. */
const logOf = ({ db, userId, now }: Context, target: string): FileLog => ({
  async find(item) {
    const row = await first<{ path: string | null; hash: string | null }>(
      db,
      'SELECT path, hash FROM deliveries WHERE user_id = ? AND target = ? AND item_id = ?',
      [userId, target, item],
    )
    return row && row.path !== null ? { path: row.path, hash: row.hash ?? '' } : undefined
  },
  keep: (item, path, hash) =>
    db.run(
      `INSERT INTO deliveries (user_id, target, item_id, path, hash, sent_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, target, item_id) DO UPDATE SET path = excluded.path, hash = excluded.hash`,
      [userId, target, item, path, hash, now()],
    ),
})

function folderTarget(context: Context, settings: Settings): Target {
  const { markdown } = settings
  const { host } = context
  const id = `folder:${markdown.folder}`
  const log = logOf(context, id)
  let hasAsked = false
  const http: Context['http'] = (...request) => {
    hasAsked = true
    return context.http(...request)
  }
  return {
    id,
    hasAsked: () => hasAsked,
    parts: [
      { what: 'bookmarks', since: 0 },
      ...(markdown.summaries ? [{ what: 'summaries' as const, since: 0 }] : []),
    ],
    updates: ['article', 'summary'],
    isLoud: false,
    maxTries: Number.POSITIVE_INFINITY, // A drive that is not plugged in comes back one day.
    async send({ kind, id: item }) {
      const { files } = host
      if (!files) return
      const { file } = await (kind === 'article' ? articleItem : summaryItem)(
        { ...context, http },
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

/** Nobody saw it here, and nobody read the article on another device, before the message could go to a phone. */
const isUnread = `status = 'new' AND NOT EXISTS
  (SELECT 1 FROM marks m WHERE m.user_id = n.user_id AND m.article_id = n.article_id AND m.read = 1)`

const atOnce = 20

/** What a target has not received yet, oldest first. A failed item comes back when its pause is over. */
function dueFor({ db, userId, now }: Context, { id, parts, updates }: Target): Promise<Due[]> {
  if (parts.length === 0) return Promise.resolve([])
  const params: (string | number)[] = []
  const selects = parts.map(({ what, since, isUnseen }) => {
    if (what !== 'bookmarks' && what !== 'summaries') {
      // Old news is no news. After a day, a message is only sent when it was tried before.
      params.push(now() - day, userId, since, what)
      return `SELECT 'notice' AS kind, id, created_at AS time, (created_at > ?${isUnseen ? " AND status = 'new'" : ''}) AS is_new
        FROM notices n WHERE user_id = ? AND created_at > ? AND status IN ('new', 'seen') AND kind = ?
        ${id === 'push' ? '' : `AND ${mayAnnounce('n', 'n.user_id')}`} ${isPhone(id) ? `AND ${isUnread}` : ''}`
    }
    params.push(userId, since)
    if (what === 'bookmarks')
      return `SELECT 'article' AS kind, m.article_id AS id, m.saved_at AS time, 1 AS is_new FROM marks m JOIN articles a ON a.id = m.article_id
        WHERE ${mayLeave('a', 'm.user_id')} AND m.user_id = ? AND m.saved_at > ? AND (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL)`
    return `SELECT 'summary' AS kind, id, created_at AS time, 1 AS is_new FROM summaries y
        WHERE ${mayTell('y', 'y.user_id')} AND user_id = ? AND ends_at > ? AND deleted = 0 AND kind <> 'visit'`
  })
  return db.all<Due>(
    `SELECT x.kind, x.id, x.time, ifnull(d.tries, 0) AS tries, d.version IS NOT NULL AS isAgain, d.error IS NOT NULL AS hasFailed, ifnull(d.error LIKE '%answered with error 424%', 0) AS wasPartial
      FROM (${selects.join(' UNION ALL ')}) x LEFT JOIN deliveries d ON d.user_id = ? AND d.target = ? AND d.item_id = x.id
      WHERE (d.item_id IS NULL AND x.is_new) OR d.retry_at <= ? OR (x.kind IN (${updates.map((kind) => `'${kind}'`)}) AND d.error IS NULL AND d.version < x.time)
      ORDER BY x.time LIMIT ${atOnce}`,
    [...params, userId, id, now()],
  )
}

async function noticeItem(context: Context, id: string): Promise<Item> {
  const notice = await first<{
    kind: NoticeKind
    title: string
    body: string
    articleId: string | null
    rule: string | null
  }>(
    context.db,
    `SELECT n.kind, n.title, ${saysOutside('n', 'n.user_id')} AS body, n.article_id AS articleId, r.name AS rule FROM notices n
      LEFT JOIN rules r ON r.user_id = n.user_id AND r.id = n.rule_id WHERE n.user_id = ? AND n.id = ?`,
    [context.userId, id],
  )
  if (!notice) throw new UserError('This message no longer exists.', 404)
  const { title, body, kind, articleId, rule } = notice
  if (!articleId)
    return { id, kind: 'news', title, url: null, text: body, markdown: body, tags: [] }
  const { file: _, ...article } = await articleItem(context, articleId)
  // The name of the rule and of the outlet say why this came and from where.
  return {
    ...article,
    id,
    kind: kind === 'alert' ? 'alert' : 'news',
    text: [body, article.text].filter(Boolean).join('\n'),
    tags: [rule ?? '', ...article.tags].filter(Boolean),
  }
}

const itemOf = (context: Context, { kind, id }: Pick<Due, 'kind' | 'id'>, settings?: Settings) =>
  kind === 'article'
    ? articleItem(context, id, settings)
    : kind === 'summary'
      ? summaryItem(context, id, settings)
      : noticeItem(context, id)

/**
 * Sends everything that is waiting. After a failure a target rests for a while, and nothing is lost meanwhile. A person
 * can ask for it in the middle of a round, and then the same things are still waiting.
 */
export const deliver = (context: Context): Promise<void> =>
  inTurn(context, 'send', () => deliverAll(context))

async function deliverAll(context: Context): Promise<void> {
  const settings = await readSettings(context.db, context.userId)
  const { notifications, timeZone } = settings
  const isAllowed = (target: Target) => (part: Part) =>
    part.what === 'bookmarks' ||
    !isHeld(notifications, target.timeZone ?? timeZone, context.now(), part.what)
  const targets = await targetsOf(context, settings)
  await Promise.all(
    targets.map((target) =>
      deliverTo(
        context,
        target.isLoud ? { ...target, parts: target.parts.filter(isAllowed(target)) } : target,
      ),
    ),
  )
}

async function deliverTo(context: Context, target: Target): Promise<void> {
  const due = await dueFor(context, target)
  for (const entry of due) {
    try {
      await target.send(entry)
      await remember(context, target.id, entry)
    } catch (error) {
      if (!(error instanceof UserError)) console.error('Flugpost: a delivery failed.', error)
      const message = messageOf(error)
      // Some services behind Apprise failed. The others get the same message with every try, so there are only a few,
      // with long pauses, because all of them can also be away for a while.
      const isPartial = error instanceof UserError && error.status === 424
      // A try before that, when Apprise itself was away, reached nobody and does not count.
      const tries = isPartial && !entry.wasPartial ? 1 : entry.tries + 1
      const retryAt = context.now() + Math.min(6 * 60, (isPartial ? 12 : 2) ** tries) * minute
      const most = isPartial ? 3 : target.maxTries
      const isOver = tries >= most || (entry.kind === 'notice' && retryAt > entry.time + day)
      await remember(context, target.id, entry, {
        message,
        tries,
        retryAt: isOver ? null : retryAt,
      })
      context.changed('connections')
      return // The next ones would most likely fail for the same reason.
    }
  }
  if (due.length > 0) context.changed('connections')
  if (due.length === atOnce) await goOn(context, target)
}

/**
 * A folder takes all bookmarks of a year in one go, unless someone chooses another one in the meantime. A service would
 * refuse so many, so its next ones wait for the next round. So do those that ask websites for whole articles: without a
 * connection, or once a website has had enough, all others would stay teasers for good, and the next alert would wait.
 */
async function goOn(context: Context, target: Target): Promise<void> {
  if (target.hasAsked?.()) return
  const settings = await readSettings(context.db, context.userId)
  if (target.id === `folder:${settings.markdown.folder}`)
    await deliverTo(context, folderTarget(context, settings))
}

const messageOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 300)

/** Saves how it went. After the last try, an item is given up but still shown as failed. The version tells what arrived. */
async function remember(
  { db, userId, now }: Context,
  target: string,
  { id, time: version }: Pick<Due, 'id' | 'time'>,
  problem?: { message: string; tries: number; retryAt: number | null },
): Promise<void> {
  await db.run(
    `INSERT INTO deliveries (user_id, target, item_id, version, sent_at, tries, retry_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (user_id, target, item_id) DO UPDATE SET version = ifnull(excluded.version, version), sent_at = excluded.sent_at, tries = excluded.tries,
      retry_at = excluded.retry_at, error = excluded.error`,
    [
      userId,
      target,
      id,
      problem ? null : version,
      now(),
      problem?.tries ?? 0,
      problem?.retryAt ?? null,
      problem?.message ?? null,
    ],
  )
}

/** Sends one item because the person asked for it. Its failure is told at once and not tried again. */
export async function sendNow(context: Context, connection: Connection, item: Item): Promise<void> {
  const connector = connectorOf(connection.connector)
  if (!connector) throw new UserError('This connection no longer works in this version.')
  if (!item.url && savesLinks(connector))
    throw new UserError(`${connector.name} only saves web addresses, and this has none.`)
  await sendItem(context, connection, connector, item)
  await remember(context, connection.id, { id: item.id, time: context.now() })
}

/** Lets everything that did not arrive count as due. */
export const retry = (userId: string, target: string, now: number): Statement => ({
  sql: 'UPDATE deliveries SET tries = 0, retry_at = ? WHERE user_id = ? AND target = ? AND error IS NOT NULL AND sent_at > ?',
  params: [now, userId, target, now - 30 * day],
})

export async function sendAgain(context: Context, target: string): Promise<void> {
  const { db, userId, now } = context
  await db.batch([retry(userId, target, now())])
  await deliver(context)
}

export interface DeliveryState {
  /** When something last arrived. */
  sentAt: number | null
  /** What went wrong since then, if anything did. */
  error: string | null
  /** Why something older is still waiting or was given up. */
  reason: string | null
  /** How many are waiting for the next try, and how many were given up. */
  waiting: number
  lost: number
}

export async function stateOf(
  { db, userId, now }: Context,
  target: string,
): Promise<DeliveryState> {
  const row = await first<Omit<DeliveryState, 'error' | 'reason'> & { failedAt: number | null }>(
    db,
    `SELECT max(CASE WHEN error IS NULL THEN sent_at END) AS sentAt, max(CASE WHEN error IS NOT NULL THEN sent_at END) AS failedAt,
      ifnull(sum(error IS NOT NULL AND retry_at IS NOT NULL), 0) AS waiting,
      ifnull(sum(error IS NOT NULL AND retry_at IS NULL AND sent_at > ?), 0) AS lost FROM deliveries WHERE user_id = ? AND target = ?`,
    [now() - 30 * day, userId, target],
  )
  if (!row) return { sentAt: null, error: null, reason: null, waiting: 0, lost: 0 }
  const { failedAt, sentAt, waiting, lost } = row
  const isBroken = failedAt !== null && failedAt > (sentAt ?? 0)
  const problem =
    isBroken || waiting + lost > 0
      ? await first<{ error: string }>(
          db,
          'SELECT error FROM deliveries WHERE user_id = ? AND target = ? AND error IS NOT NULL ORDER BY sent_at DESC LIMIT 1',
          [userId, target],
        )
      : undefined
  const reason = problem?.error ?? null
  return { sentAt, waiting, lost, error: isBroken ? reason : null, reason }
}

export async function folderError(context: Context): Promise<string | undefined> {
  const { markdown } = await readSettings(context.db, context.userId)
  if (!markdown.folder) return undefined
  return (await stateOf(context, `folder:${markdown.folder}`)).error ?? undefined
}
