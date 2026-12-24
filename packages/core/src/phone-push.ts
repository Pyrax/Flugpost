import { syncNow } from './connecting.ts'
import { type Context, type PushAddress, UserError } from './context.ts'
import { first } from './db.ts'
import { askServer, type ServerPlace } from './exchange.ts'
import { isNoMail } from './mail/privacy.ts'
import { inTurn, readPlace, syncState } from './places.ts'
import { type FeedRow, refreshFeed } from './refresh.ts'
import { readValue, saveValue } from './settings.ts'

/** What the server of this phone knows for push. */
interface Joined {
  /** The server, and the connection with it. Someone may connect the same one again. */
  url: string
  place?: string
  endpoint: string
  service: string
  at: number
}

const key = 'device:push'
const day = 86_400_000
const patience = 20_000

/** The server that this phone syncs with, unless it syncs elsewhere or not at all. */
async function serverOf(context: Context): Promise<ServerPlace | undefined> {
  const place = await readPlace(context)
  return place?.kind === 'server' ? place : undefined
}

const readJoined = ({ db, userId }: Context) => readValue<Joined | null>(db, userId, key)

export interface PhonePush {
  /** The server that could tell this phone something. Nothing without one. */
  server?: string
  isOn: boolean
  /** Who passes the messages on. */
  service?: string
  /** The server tells about new articles, so this phone does not have to. */
  tellsNews: boolean
}

export async function phonePush(context: Context): Promise<PhonePush> {
  const server = context.host.push && (await serverOf(context))
  if (!server) return { isOn: false, tellsNews: false }
  const [joined, { error }] = await Promise.all([readJoined(context), syncState(context)])
  const isOn = joined?.url === server.url
  const isWell = isOn && !error && Math.abs(context.now() - joined.at) < 2 * day
  return {
    server: new URL(server.url).host,
    isOn,
    service: isOn ? joined.service : undefined,
    // The server knows nothing of the emails that this phone reads.
    tellsNews: isWell && !(await hasEmails(context)),
  }
}

const hasEmails = async ({ db, userId }: Context) =>
  Boolean(
    await first(
      db,
      `SELECT 1 AS yes FROM subscriptions s WHERE s.user_id = ? AND s.deleted = 0 AND NOT ${isNoMail('s.feed_id')} LIMIT 1`,
      [userId],
    ),
  )

/** Signs this phone up with its push service, and tells the server how to reach it there. */
export const joinPush = (context: Context) => inTurn(context, 'push', () => join(context))

export const leavePush = (context: Context) => inTurn(context, 'push', () => leave(context))

/** Keeps the server up to date, because the address of this phone can change. */
export const renewPush = (context: Context) => inTurn(context, 'push', () => renew(context))

async function join(context: Context): Promise<void> {
  const { host } = context
  const server = await serverOf(context)
  if (!host.push || !server) throw new UserError('Connect this phone with a Flugpost server first.')
  const address = await host.push.start(await keyOf(context, server))
  try {
    await tellServer(context, server, address)
  } catch (error) {
    await host.push.stop().catch(() => {})
    throw error
  }
}

/** With this key, the push service knows whose messages it may pass on. */
async function keyOf({ http }: Context, { url, token }: ServerPlace): Promise<string> {
  const response = await http(`${url.replace(/\/+$/, '')}/api/push-key`, {
    own: true,
    timeout: patience,
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => {
    throw new UserError(`${new URL(url).host} could not be reached.`)
  })
  const { key } = (response.ok ? JSON.parse(response.text) : {}) as { key?: string }
  if (!key) throw new UserError(`The server answered with error ${response.status}.`)
  return key
}

async function tellServer(
  context: Context,
  server: ServerPlace,
  address: PushAddress,
): Promise<void> {
  const { endpoint, keys, service } = address
  await askServer(context, server, 'push.add', { endpoint, keys }, patience)
  const { url, id: place } = server
  await saveValue(context, key, { url, place, endpoint, service, at: context.now() })
  context.changed('settings')
}

async function leave(context: Context): Promise<void> {
  const joined = await readJoined(context)
  if (!joined) return
  await context.host.push?.stop().catch(() => {})
  await saveValue(context, key, null)
  context.changed('settings')
  const server = await serverOf(context)
  // When this fails, the server hears it from the push service with its next message.
  if (server?.url === joined.url)
    await askServer(context, server, 'push.remove', { endpoint: joined.endpoint }, 5_000).catch(
      () => {},
    )
}

async function renew(context: Context): Promise<void> {
  const joined = await readJoined(context)
  if (!joined) return
  const server = await serverOf(context)
  const address = await context.host.push?.current()
  // The push service was removed, or this phone no longer belongs to that server.
  if (!address || server?.url !== joined.url) return leave(context)
  const isKnown = address.endpoint === joined.endpoint && server.id === joined.place
  if (isKnown && Math.abs(context.now() - joined.at) < day) return
  await tellServer(context, server, address)
}

/** Fetches what a message of the server is about, because this phone may not have it yet. */
export async function bring(
  context: Context,
  { feedId, articleId, summaryId }: { feedId?: string; articleId?: string; summaryId?: string },
): Promise<void> {
  const { db, userId } = context
  if (summaryId) {
    const known = 'SELECT 1 AS yes FROM summaries WHERE user_id = ? AND id = ? AND deleted = 0'
    if (!(await first(db, known, [userId, summaryId]))) await syncNow(context)
  }
  if (!articleId || !feedId) return
  if (await first(db, 'SELECT 1 AS yes FROM articles WHERE id = ?', [articleId])) return
  const feed = () =>
    first<FeedRow>(
      db,
      `SELECT f.* FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.deleted = 0
        WHERE f.id = ?`,
      [userId, feedId],
    )
  const known = await feed()
  // It was added on another device a moment ago.
  if (!known) await syncNow(context)
  const found = known ?? (await feed())
  if (found) await refreshFeed(context, found)
}
