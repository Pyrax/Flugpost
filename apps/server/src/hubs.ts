import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { type Db, type Host, type Http, type Hub, UserError } from '@flugpost/core'
import { isAtHome } from '@flugpost/core/http'
import { readValue, writeValue } from '@flugpost/core/settings'
import { type Context, Hono } from 'hono'

const minute = 60_000
const day = 86_400_000

/** For so long we want to be told, and then ask again. Some hubs forget us earlier. */
const lease = 10 * day
/** Some hubs send the whole feed, and no feed may be larger. */
const largest = 12_000_000
/** In place of the number of tries for a hub that does not want to tell us anything. */
const refused = 100

interface Options {
  db: Db
  http: Http
  /** The address of this server that its administrator chose. */
  url?: string
  now?: () => number
  /** Starts a round of visits soon. Without it, the next regular round visits the feeds with news. */
  wake?: () => void
}

/** What only this server can write and check, from one secret that never leaves it. */
function createSeal(secret: string) {
  const sign = (...parts: string[]) =>
    createHmac('sha256', secret).update(parts.join('\n')).digest('hex')
  const isSame = (mark: string, right: Buffer) => {
    const given = Buffer.from(mark, 'hex')
    return given.length === right.length && timingSafeEqual(given, right)
  }
  /** Tells apart which hub has an address, so that a hub that a website has left can no longer use it. */
  const nameOf = ({ url, topic }: Hub) => sign('hub', url, topic).slice(0, 16)
  /** With this, the hub signs what it tells about a feed. */
  const wordFor = (id: string, { url, topic }: Hub) => sign('word', id, url, topic)
  return {
    nameOf,
    wordFor,
    /** The end of the address where a hub tells something about a feed. */
    codeFor(id: string, hub: Hub): string {
      const name = nameOf(hub)
      return `${id}.${name}.${sign('code', id, name)}`
    },
    /** The feed and the hub that such an address is for. */
    read(code: string): { id: string; name: string } | undefined {
      const [, id, name, mark = ''] =
        /^([\da-z]{1,40})\.([\da-f]{16})\.([\da-f]{64})$/.exec(code) ?? []
      if (!id || !name) return undefined
      return isSame(mark, Buffer.from(sign('code', id, name), 'hex')) ? { id, name } : undefined
    },
    /** Reads a message piece by piece and keeps nothing of it, so that nobody can fill the memory with large ones. */
    async isFrom(hub: Hub, id: string, signature: string, body: ReadableStream | null) {
      const [, bits, mark = ''] = /^sha(1|256|384|512)=([\da-f]+)$/i.exec(signature) ?? []
      if (!bits || !body) return false
      const hmac = createHmac(`sha${bits}`, wordFor(id, hub))
      const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader()
      let size = 0
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        size += part.value.length
        if (size > largest) {
          await reader.cancel()
          throw new UserError('This is too large.', 413)
        }
        hmac.update(part.value)
      }
      return isSame(mark, hmac.digest())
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
export async function createHubs({ db, http, url, now = Date.now, wake }: Options) {
  const write = (key: string, value: unknown) => {
    const { sql, params } = writeValue('server', key, value, now())
    return db.run(sql, params)
  }
  let secret = await readValue<string>(db, 'server', 'secret:hubs')
  if (!secret) {
    secret = randomBytes(32).toString('hex')
    await write('secret:hubs', secret)
  }
  const seal = createSeal(secret)

  let address = await readValue<string>(db, 'server', 'hubs:address')
  const moveTo = async (next: string) => {
    // Until now, nobody looked for hubs. So each file is read once more, also when nothing in it is new. For a mailbox
    // the mark says how far it was read.
    if (!address)
      await db.run(
        'UPDATE feeds SET etag = NULL, last_modified = NULL, print = NULL WHERE hub IS NULL AND mail IS NULL',
      )
    address = next
    await write('hubs:address', next)
  }
  if (url && url !== address) {
    await moveTo(url)
    // The hubs only know the old address, and some could not even reach that.
    await db.run(
      'UPDATE feeds SET hub_tries = 0, hub_asked_at = NULL, hub_until = NULL WHERE hub IS NOT NULL',
    )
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
      'hub.callback': `${address}/api/hub/${seal.codeFor(id, hub)}`,
      'hub.secret': seal.wordFor(id, hub),
      'hub.lease_seconds': String(lease / 1000),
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
    door: createDoor(db, seal, now, wake),
    /** Where nobody told the server its address, the first page that someone opens tells it. */
    async learnAddress(origin: string): Promise<void> {
      if (isKnown || !isPublic(origin)) return
      isKnown = true
      // People may use two addresses in turn, and hubs can reach both. So nothing is asked again.
      if (origin === address) return
      await moveTo(origin).catch((error) =>
        // When nothing more can be stored, the page still opens.
        console.error('Flugpost: the address of the server was not kept.', error),
      )
    },
  }
}

/** Everything below /api/hub, where hubs ask and tell. */
function createDoor(
  db: Db,
  seal: ReturnType<typeof createSeal>,
  now: () => number,
  wake?: () => void,
) {
  const door = new Hono<{ Variables: { id: string; name: string } }>()

  door.use('/:code', async (c, next) => {
    const code = seal.read(c.req.param('code'))
    if (!code) return c.body(null, 404)
    c.set('id', code.id)
    c.set('name', code.name)
    return next()
  })

  /** The hub of a feed, if it is still the one that this address was made for. */
  const hubOf = async (id: string, name: string) => {
    const [hub] = await db.all<Hub & { tries: number; isFollowed: number }>(
      `SELECT hub AS url, hub_topic AS topic, hub_tries AS tries, EXISTS (SELECT 1 FROM subscriptions WHERE feed_id = feeds.id AND deleted = 0)
        AS isFollowed FROM feeds WHERE id = ? AND hub IS NOT NULL`,
      [id],
    )
    return hub && seal.nameOf(hub) === name ? hub : undefined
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
    const id = c.get('id')
    const hub = await hubOf(id, c.get('name'))
    const mode = c.req.query('hub.mode')
    if (mode === 'unsubscribe' && !hub?.isFollowed) return confirm(c)
    if (!hub?.isFollowed || hub.topic !== c.req.query('hub.topic')) return c.body(null, 404)
    if (mode === 'denied') {
      if (hub.tries !== refused)
        await db.run('UPDATE feeds SET hub_until = NULL, hub_tries = ? WHERE id = ?', [refused, id])
      return c.body(null, 200)
    }
    const answer = confirm(c)
    // After a no, it is asked again in a month, and only then can it say yes.
    if (mode !== 'subscribe' || !answer.ok || hub.tries === refused) return c.body(null, 404)
    const promised = (Number(c.req.query('hub.lease_seconds')) || 0) * 1000
    const until = now() + Math.min(lease, Math.max(60 * minute, promised))
    await db.run(
      'UPDATE feeds SET hub_until = ?, hub_tries = 0 WHERE id = ? AND ifnull(hub_until, 0) < ?',
      [until, id, until - 30 * minute],
    )
    return answer
  })

  door.post('/:code', async (c) => {
    const id = c.get('id')
    const hub = await hubOf(id, c.get('name'))
    if (!hub?.isFollowed) {
      // It may then forget us. Whoever follows the feed again later asks again.
      if (hub)
        await db.run(
          'UPDATE feeds SET hub_until = NULL, hub_asked_at = NULL WHERE id = ? AND hub_until IS NOT NULL',
          [id],
        )
      return c.body(null, 410)
    }
    const signature = c.req.header('x-hub-signature') ?? ''
    // The answer to an invented message is the same, so that nobody can find out how to sign one.
    if (await seal.isFrom(hub, id, signature, c.req.raw.body)) await hear(id)
    return c.body(null, 202)
  })

  /**
   * Remembers that there is something new, and has the feed visited unless that happened within the last minute or the
   * website needs a rest. Someone who sends one message after the other causes few changes in the database.
   */
  async function hear(id: string): Promise<void> {
    const time = now()
    const soon = `max(?1, ifnull(fetched_at, 0) + ${minute}, ifnull(rest_until, 0))`
    const [plan] = await db.all<{ at: number }>(
      `UPDATE feeds SET told_at = ?1, next_fetch_at = min(next_fetch_at, ${soon}) WHERE id = ?2
        AND (next_fetch_at > ${soon} OR ifnull(told_at, 0) <= ?1 - ${minute}) RETURNING next_fetch_at AS at`,
      [time, id],
    )
    if (plan && plan.at <= time) wake?.()
  }

  return door
}
