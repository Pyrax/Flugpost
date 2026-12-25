import { type Context, type PushAddress, UserError } from './context.ts'
import { askServer, type ServerPlace } from './exchange.ts'
import { type Place, readPlace } from './places.ts'
import { readSettings, readValue, saveValue } from './settings.ts'
import { inTurn } from './turns.ts'

/** What the server of this phone knows for push. */
interface Joined {
  /** The server, and the connection with it. Someone may connect the same one again. */
  url: string
  place?: string
  /** The public key of that server. */
  key: string
  endpoint: string
  service: string
  timeZone: string
  /** When it last answered this phone. The phone asks every day. */
  at: number
}

const key = 'device:push'
const day = 86_400_000
const patience = 20_000

const readJoined = ({ db, userId }: Context) => readValue<Joined | null>(db, userId, key)

/** The server that this phone syncs with, unless it syncs elsewhere or not at all. */
async function serverOf(context: Context): Promise<ServerPlace | undefined> {
  const place = await readPlace(context)
  return place?.kind === 'server' ? place : undefined
}

export interface PhonePush {
  /** The server that could tell this phone something. Nothing without one. */
  server?: string
  isOn: boolean
  /** Who passes the messages on. */
  service?: string
}

export async function phonePush(context: Context): Promise<PhonePush> {
  const server = context.host.push && (await serverOf(context))
  if (!server) return { isOn: false }
  const joined = await readJoined(context)
  const isOn = joined?.url === server.url
  return { server: new URL(server.url).host, isOn, service: isOn ? joined.service : undefined }
}

/**
 * When the server last told this phone about new articles, and whether it has given no sign of life for two days.
 * Nothing while that is off.
 */
export async function newsFromServer(
  context: Context,
): Promise<{ heardAt: number; isGone: boolean } | undefined> {
  if (!context.host.push) return undefined
  const joined = await readJoined(context)
  const address = joined && (await context.host.push.current())
  if (!address) return undefined
  const now = context.now()
  // A later time is from a clock that was ahead for a while.
  const [heardAt = 0, answeredAt = 0] = [address.heardAt ?? 0, joined.at].map((time) =>
    time <= now ? time : 0,
  )
  return { heardAt, isGone: Math.max(heardAt, answeredAt) < now - 2 * day }
}

/** Signs this phone up with its push service, and tells the server how to reach it there. */
export const joinPush = (context: Context) => inTurn(context, 'push', () => join(context))

export const leavePush = (context: Context) => inTurn(context, 'push', () => leave(context))

/** Keeps the server up to date, because the address of this phone can change. */
export const renewPush = (context: Context) => inTurn(context, 'push', () => renew(context))

/**
 * Someone is about to connect this phone with another place, or as another person. That is the last chance to tell the
 * old server. When it is the same one, the next round signs this phone up again, for whoever it belongs to by then.
 */
export const partPush = (context: Context, next: Place) =>
  inTurn(context, 'push', async () => {
    const joined = await readJoined(context)
    if (!joined) return
    if (next.kind === 'server' && next.url === joined.url) await tellGone(context, joined)
    else await leave(context)
  })

async function join(context: Context): Promise<void> {
  const { host } = context
  const server = await serverOf(context)
  if (!host.push || !server) throw new UserError('Connect this phone with a Flugpost server first.')
  const known = await keyOf(context, server)
  try {
    await tellServer(context, server, known, await host.push.start(known))
  } catch (error) {
    await host.push.stop().catch(() => {})
    // A server from before this was possible lets no phone do it.
    const isOld = error instanceof UserError && (error.status === 403 || error.status === 404)
    throw isOld ? new UserError('Your server is too old for this. Update it first.') : error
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
  known: string,
  { endpoint, keys, service }: PushAddress,
): Promise<void> {
  const { url, id: place } = server
  const { timeZone } = await readSettings(context.db, context.userId)
  await askServer(context, server, 'push.add', { endpoint, keys, timeZone }, patience)
  const joined: Joined = { url, place, key: known, endpoint, service, timeZone, at: context.now() }
  await saveValue(context, key, joined)
  context.changed('settings')
}

async function leave(context: Context): Promise<void> {
  const joined = await readJoined(context)
  if (!joined) return
  await context.host.push?.stop().catch(() => {})
  await saveValue(context, key, null)
  context.changed('settings')
  await tellGone(context, joined)
}

/** When this fails, the server forgets this phone after two weeks. */
async function tellGone(context: Context, { url, endpoint }: Joined): Promise<void> {
  const server = await serverOf(context)
  if (server?.url === url)
    await askServer(context, server, 'push.remove', { endpoint }, 5_000).catch(() => {})
}

async function renew(context: Context): Promise<void> {
  const joined = await readJoined(context)
  if (!joined) return
  const server = await serverOf(context)
  const address = await context.host.push?.current()
  // The push service was removed, or this phone no longer belongs to that server.
  if (!address || server?.url !== joined.url) return leave(context)
  const { timeZone } = await readSettings(context.db, context.userId)
  const isSame = server.id === joined.place
  const isKnown = isSame && address.endpoint === joined.endpoint && timeZone === joined.timeZone
  if (isKnown && Math.abs(context.now() - joined.at) < day) return
  // One that was set up anew has another key, and the push service takes nothing from it for this address.
  if (!isSame && (await keyOf(context, server)) !== joined.key) return leave(context)
  await tellServer(context, server, joined.key, address)
}
