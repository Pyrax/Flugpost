import type { Db, Host, Http, Hub } from '@flugpost/core'
import { tooFast } from '@flugpost/core/feed/health'
import { isAtHome } from '@flugpost/core/http'
import { readValue, writeValue } from '@flugpost/core/settings'
import { type Context, Hono } from 'hono'
import { sizeLimit } from './limit.ts'

const minute = 60_000
const day = 86_400_000

interface Options {
  db: Db
  http: Http
  /** The address of this server that its administrator chose. */
  url?: string
  now?: () => number
}

const bytes = (text: string) => new TextEncoder().encode(text)
const hex = (data: ArrayBuffer | Uint8Array) => Buffer.from(data as Uint8Array).toString('hex')

const keyFor = (secret: string, hash: string) =>
  crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash }, false, ['sign', 'verify'])

/** What only this server can write and check, from one secret that never leaves it. */
async function createSeal(secret: string) {
  const key = await keyFor(secret, 'SHA-256')
  const sign = async (...parts: string[]) =>
    hex(await crypto.subtle.sign('HMAC', key, bytes(parts.join('\n'))))
  /** With this, the hub signs what it tells about a feed. */
  const wordFor = (id: string, { url, topic }: Hub) => sign('word', id, url, topic)
  return {
    wordFor,
    /** The end of the address where the hub tells something about a feed. */
    codeFor: async (id: string) => `${id}.${await sign('code', id)}`,
    /** The feed that such an address is about. */
    async feedOf(code: string): Promise<string | undefined> {
      const [, id, mark = ''] = /^([\da-z]{1,40})\.([\da-f]{64})$/.exec(code) ?? []
      if (!id) return undefined
      const isOurs = await crypto.subtle.verify(
        'HMAC',
        key,
        Buffer.from(mark, 'hex'),
        bytes(`code\n${id}`),
      )
      return isOurs ? id : undefined
    },
    async isFrom(hub: Hub, id: string, signature: string, body: ArrayBuffer): Promise<boolean> {
      const [, bits, mark = ''] = /^sha(1|256|384|512)=([\da-f]+)$/i.exec(signature) ?? []
      if (!bits) return false
      const word = await keyFor(await wordFor(id, hub), `SHA-${bits}`)
      return crypto.subtle.verify('HMAC', word, Buffer.from(mark, 'hex'), body)
    },
  }
}

/** Names in a private network cannot be reached by a hub, and it need not know them. */
const isPublic = (url: string) =>
  url.startsWith('https://') && !isAtHome(url) && !/\.ts\.net(?=[:/]|$)/i.test(url)

export type Hubs = Awaited<ReturnType<typeof createHubs>>

/**
 * Lets websites tell this server about new articles (WebSub, https://www.w3.org/TR/websub/).
 *
 * Anyone on the internet can send something to the address for hubs. So it holds a code that only this server can make,
 * and a message counts only with a signature that only the hub can make. Without the code, not even the database is
 * asked. And a message never brings an article: it only makes the server visit the feed, at most once a minute.
 */
export async function createHubs({ db, http, url, now = Date.now }: Options) {
  const write = (key: string, value: unknown) => {
    const { sql, params } = writeValue('server', key, value, now())
    return db.run(sql, params)
  }
  let secret = await readValue<string>(db, 'server', 'secret:hubs')
  if (!secret) {
    secret = hex(crypto.getRandomValues(new Uint8Array(32)))
    await write('secret:hubs', secret)
  }
  const seal = await createSeal(secret)

  let address = await readValue<string>(db, 'server', 'hubs:address')
  if (url && url !== address) {
    address = url
    await write('hubs:address', url)
    // Hubs that could not reach the old address get another try.
    await db.run('UPDATE feeds SET hub_tries = 0, hub_asked_at = NULL WHERE hub_tries > 0')
  }
  let isKnown = Boolean(url)

  const ask: NonNullable<Host['askHub']> = async (id, hub) => {
    if (!address || !isPublic(address)) return
    // First, because some hubs call back before they answer.
    await db.run('UPDATE feeds SET hub_asked_at = ?, hub_tries = hub_tries + 1 WHERE id = ?', [
      now(),
      id,
    ])
    const wish = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.topic': hub.topic,
      'hub.callback': `${address}/api/hub/${await seal.codeFor(id)}`,
      'hub.secret': await seal.wordFor(id, hub),
      'hub.lease_seconds': String((10 * day) / 1000),
      // Hubs from before the standard insist on it.
      'hub.verify': 'async',
    })
    await http(hub.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: wish.toString(),
      timeout: 10_000,
      maxBytes: 10_000,
      onlyStart: true,
    })
  }

  return {
    ask,
    /** `visit` starts to look at a feed and does not wait, because the hub wants its answer at once. */
    door: (visit: (id: string) => void) => createDoor(db, seal, now, visit),
    /** Where nobody told the server its address, the first page that someone opens tells it. */
    async learnAddress(origin: string): Promise<void> {
      if (isKnown || !isPublic(origin)) return
      isKnown = true
      if (origin === address) return
      address = origin
      await write('hubs:address', origin)
    },
  }
}

/** Everything below /api/hub, where hubs ask and tell. */
function createDoor(
  db: Db,
  seal: Awaited<ReturnType<typeof createSeal>>,
  now: () => number,
  visit: (id: string) => void,
) {
  const door = new Hono<{ Variables: { feed: string } }>()

  door.use('/:code', async (c, next) => {
    const id = await seal.feedOf(c.req.param('code'))
    if (!id) return c.body(null, 404)
    c.set('feed', id)
    return next()
  })

  /** The hub of a feed as long as someone here follows the feed. */
  const hubOf = async (id: string): Promise<Hub | undefined> => {
    const [hub] = await db.all<Hub>(
      `SELECT hub AS url, hub_topic AS topic FROM feeds WHERE id = ? AND hub IS NOT NULL AND EXISTS
        (SELECT 1 FROM subscriptions WHERE feed_id = feeds.id AND deleted = 0)`,
      [id],
    )
    return hub
  }

  const confirm = (c: Context) => {
    const challenge = c.req.query('hub.challenge') ?? ''
    return /^[!-~]{1,1000}$/.test(challenge)
      ? // No browser may take it for a page.
        c.body(challenge, 200, { 'Content-Type': 'application/octet-stream' })
      : c.body(null, 404)
  }

  /** The hub wants to know whether it was really us who asked, and says for how long it will tell us news. */
  door.get('/:code', async (c) => {
    const id = c.get('feed')
    const hub = await hubOf(id)
    const mode = c.req.query('hub.mode')
    if (mode === 'unsubscribe' && !hub) return confirm(c)
    if (!hub || hub.topic !== c.req.query('hub.topic')) return c.body(null, 404)
    if (mode === 'denied') {
      // It gets asked again after a month.
      await db.run('UPDATE feeds SET hub_until = NULL, hub_tries = 6 WHERE id = ?', [id])
      return c.body(null, 200)
    }
    const answer = confirm(c)
    if (mode !== 'subscribe' || !answer.ok) return c.body(null, 404)
    const lease = (Number(c.req.query('hub.lease_seconds')) || 0) * 1000
    const until = now() + Math.min(30 * day, Math.max(60 * minute, lease))
    await db.run(
      'UPDATE feeds SET hub_until = ?, hub_tries = 0 WHERE id = ? AND ifnull(hub_until, 0) < ?',
      [until, id, until - 30 * minute],
    )
    return answer
  })

  door.post('/:code', sizeLimit(5_000_000), async (c) => {
    const id = c.get('feed')
    const hub = await hubOf(id)
    // It may then forget us.
    if (!hub) return c.body(null, 410)
    const signature = c.req.header('x-hub-signature') ?? ''
    // The answer to an invented message is the same, so that nobody can find out how to sign one.
    if (await seal.isFrom(hub, id, signature, await c.req.arrayBuffer())) await hear(id)
    return c.body(null, 202)
  })

  /**
   * Remembers that there is something new, and visits the feed unless that happened within the last minute. Someone who
   * sends one message after the other causes few changes in the database.
   */
  async function hear(id: string): Promise<void> {
    const time = now()
    const soon = `max(?1, ifnull(fetched_at, 0) + ${minute})`
    const [plan] = await db.all<{ at: number }>(
      `UPDATE feeds SET told_at = ?1, next_fetch_at = min(next_fetch_at, ${soon}) WHERE id = ?2
        AND (next_fetch_at > ${soon} OR ifnull(told_at, 0) < ?1 - 20000) AND ifnull(error, '') <> ?3
        RETURNING next_fetch_at AS at`,
      [time, id, tooFast],
    )
    if (plan && plan.at <= time) visit(id)
  }

  return door
}
