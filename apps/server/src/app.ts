import {
  type CommandName,
  commands,
  type Engine,
  type EngineEvent,
  UserError,
} from '@flugpost/core'
import {
  createSession,
  createUser,
  endSession,
  hasPassword,
  hasUsers,
  isOccupied,
  login,
  pairDevice,
  readSession,
  type Session,
  setPassword,
} from '@flugpost/core/accounts'
import { type Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { createDrive } from './drive.ts'
import type { Hubs } from './hubs.ts'
import { createLimit, sizeLimit, visitorOf } from './limit.ts'
import { answerMcp } from './mcp.ts'
import { answerStop } from './stopped.ts'

export interface AppOptions {
  engine: Engine
  /** The first account needs this code. Without one, whoever comes first may create it. */
  setupCode?: string
  /** The public key for push notifications. */
  pushKey?: string
  /** Takes messages about new articles from other servers. */
  hubs?: Hubs
  /** The address of the visitor, to slow down guessing of passwords. */
  addressOf: (c: Context) => string
}

type Env = { Variables: { session: Session; token: string } }

const cookie = 'flugpost'
const quarter = 90 * 86_400

const isSecure = (c: Context) =>
  new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https'

/** Only pages of this server may use its cookie. Browsers tell where a request comes from. */
function isOwnPage(c: Context): boolean {
  const site = c.req.header('sec-fetch-site')
  if (site) return site === 'same-origin' || site === 'none'
  const origin = c.req.header('origin')
  // A page without an address of its own says "null".
  return !origin || (URL.canParse(origin) && new URL(origin).host === c.req.header('host'))
}

/** Android also calls itself Linux, and Edge and Opera also say Chrome, so the more exact names come first. */
const systems = ['Android', 'iPhone', 'iPad', 'Windows', 'Mac OS', 'Linux']
const browsers = ['Edg', 'OPR', 'Firefox', 'Chrome', 'Safari']
const deviceName = (agent = '') => {
  const system = systems.find((name) => agent.includes(name))?.replace('Mac OS', 'Mac')
  const browser = browsers
    .find((name) => agent.includes(name))
    ?.replace('Edg', 'Edge')
    .replace('OPR', 'Opera')
  return [browser, system].filter(Boolean).join(', ') || 'Browser'
}

async function fields(c: Context) {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const text = (name: string) => String(body[name] ?? '').slice(0, 400)
  return { name: text('name'), password: text('password'), code: text('code') }
}

const giveCookie = (c: Context, token: string) =>
  setCookie(c, cookie, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: isSecure(c),
    maxAge: quarter,
  })

/** Everything that works without an account: the first account, signing in and out, and invitations. */
function addDoor(app: Hono<Env>, { engine: { system }, setupCode, addressOf }: AppOptions): void {
  // An office shares one address, so wrong passwords count for each name, and only many of them for the address.
  const guesses = createLimit(12, 15 * 60_000, system.now)
  const visitors = createLimit(100, 15 * 60_000, system.now)

  const signIn = async (c: Context, userId: string) => {
    const token = await createSession(system, userId, 'web', deviceName(c.req.header('user-agent')))
    giveCookie(c, token)
    return c.json({})
  }

  /** Only wrong answers count. The limit for the name comes with the address, so nobody locks out someone else. */
  const guard = (c: Context, name: string) => {
    const address = addressOf(c)
    const visitor = visitorOf(address)
    const both = `${visitor} ${name.trim().toLowerCase()}`
    const isFree = visitors.take(visitor)
    if (!isFree || !guesses.take(both)) {
      if (isFree) visitors.giveBack(visitor)
      throw new UserError('Too many attempts. Wait a few minutes.', 429)
    }
    return {
      passed() {
        visitors.giveBack(visitor)
        guesses.giveBack(both)
      },
      /** For tools such as fail2ban, and for whoever wonders why a sign-in fails. */
      failed: () => console.warn(`Flugpost: Failed sign-in from ${address}`),
    }
  }

  app.get('/api/door', async (c) => {
    const token = getCookie(c, cookie)
    const name = token && (await readSession(system, token))?.name
    const signedIn = Boolean(name)
    // Every start of the app comes by here first. The session may have become longer while a window was open, which had
    // no way to tell the browser.
    if (token && signedIn) giveCookie(c, token)
    // Nobody in between may keep an answer with a cookie.
    c.header('Cache-Control', 'no-store')
    const fresh = !signedIn && !(await hasUsers(system))
    return c.json({ fresh, needsCode: Boolean(setupCode), signedIn, name })
  })

  const door = ['setup', 'login', 'invite', 'invited', 'logout'].map((name) => `/api/${name}`)
  app.on('POST', door, sizeLimit(20_000), async (c, next) => {
    if (!isOwnPage(c)) throw new UserError('This came from another website.', 403)
    await next()
  })
  app.post('/api/setup', async (c) => {
    const { passed } = guard(c, 'setup')
    const { name, password, code } = await fields(c)
    if (await hasUsers(system)) throw isOccupied()
    if (setupCode && code.trim().toUpperCase() !== setupCode.toUpperCase())
      throw new UserError('This is not the code from the log of the server.', 403)
    passed()
    return signIn(c, await createUser(system, { name, password, role: 'owner', isFirst: true }))
  })
  app.post('/api/login', async (c) => {
    const { name, password } = await fields(c)
    const { passed, failed } = guard(c, name)
    const userId = await login(system, name, password)
    if (!userId) {
      failed()
      throw new UserError('This name or password is not right.', 403)
    }
    passed()
    return signIn(c, userId)
  })
  const readInvitation = async (code: string) => {
    const session = await readSession(system, code)
    if (session?.kind !== 'invite')
      throw new UserError('This link was used already or is too old. Ask for a new one.', 403)
    return session
  }
  /** Whom a link is for, before they choose their password. Nobody guesses 256 bits, so tries are not counted. */
  app.post('/api/invited', async (c) => {
    const { userId, name } = await readInvitation((await fields(c)).code)
    return c.json({ name, isReset: await hasPassword(system, userId) })
  })
  app.post('/api/invite', async (c) => {
    const { code, password } = await fields(c)
    const session = await readInvitation(code)
    // Whoever needs a new password may have lost a phone too, so its key ends as well.
    await setPassword(system, session.userId, password, { devices: true })
    await endSession(system, code)
    // The list of people says that someone has not come yet.
    system.emit({ type: 'changed', topics: ['accounts'] })
    return signIn(c, session.userId)
  })
  app.post('/api/logout', async (c) => {
    const token = getCookie(c, cookie)
    if (token) await endSession(system, token)
    deleteCookie(c, cookie, { path: '/' })
    return c.json({})
  })
}

/** Tells a page what changed for as long as it is open. */
function sendEvents(c: Context<Env>, engine: Engine) {
  const { userId, kind } = c.get('session')
  const token = c.get('token')
  /** The words of a chat or of a note on a private email are for the person. A script only hears where to look. */
  const forKey = (event: EngineEvent) =>
    event.type === 'changed' ? { type: event.type, topics: event.topics } : undefined
  return streamSSE(c, async (stream) => {
    let checkedAt = Date.now()
    let isOpen = true
    /** Someone may sign this device out or remove the person while the connection stays open. */
    const isSignedIn = async () => {
      if (isOpen && Date.now() - checkedAt > 1000) {
        checkedAt = Date.now()
        isOpen = Boolean(await readSession(engine.system, token))
      }
      return isOpen
    }
    // One after the other, because the parts of an answer have to keep their order.
    let sending: Promise<void> = Promise.resolve()
    const send = (event: EngineEvent) => {
      if (event.userId && event.userId !== userId) return
      const news = kind === 'device' ? forKey(event) : event
      if (!news) return
      sending = sending.then(async () => {
        if (await isSignedIn()) await stream.writeSSE({ data: JSON.stringify(news) })
        else await stream.close()
      })
    }
    const stop = engine.subscribe(send)
    stream.onAbort(stop)
    while (!stream.aborted && !stream.closed && (await isSignedIn())) {
      await stream.write(': still here\n\n')
      await stream.sleep(25_000)
    }
    stop()
  })
}

export function createApp(options: AppOptions) {
  const { engine, pushKey } = options
  const { system } = engine
  const app = new Hono<Env>()

  app.onError((error, c) => {
    if (error instanceof UserError) return c.json({ error: error.message }, error.status as 400)
    console.error('Flugpost:', error)
    return answerStop(error, system.now()) ?? c.json({ error: 'The server had a problem.' }, 500)
  })

  app.use(async (c, next) => {
    await next()
    const { headers } = c.res
    headers.set('X-Content-Type-Options', 'nosniff')
    headers.set('Referrer-Policy', 'no-referrer')
    // Only the frame of a plugin is shown inside a page, and only inside our own.
    headers.set(
      'Content-Security-Policy',
      c.req.path.endsWith('/plugin.html') ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
    )
    if (isSecure(c)) headers.set('Strict-Transport-Security', 'max-age=31536000')
  })

  app.get('/api/health', async (c) => {
    await system.db.all('SELECT version FROM schema_version LIMIT 1')
    return c.json({ ok: true })
  })

  addDoor(app, options)
  if (options.hubs) app.route('/api/hub', options.hubs.door)
  app.route('/', createDrive(system))

  /** For apps, which have no page of their own here. */
  app.post('/api/pair', sizeLimit(20_000), async (c) => {
    const { code, name } = await fields(c)
    return c.json({ key: await pairDevice(system, code, name) })
  })

  /** Browsers come with a cookie, apps and scripts with a key. Links and codes open nothing else. */
  const signedIn = async (c: Context<Env>, next: () => Promise<void>) => {
    // A name and a password in this header are for the drive or for a web server in front of this one.
    const key = /^(?:Bearer\s+)?(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1]
    const token = key ?? getCookie(c, cookie)
    const session = token ? await readSession(system, token) : undefined
    // Someone else may have signed in in this browser while an older window is still open for the person before.
    const person = c.req.header('x-flugpost-person')
    const isOther = person !== undefined && person !== encodeURIComponent(session?.name ?? '')
    if (!session || session.kind === 'invite' || session.kind === 'pair' || isOther)
      return c.json({ error: 'Please sign in.' }, 401, {
        'WWW-Authenticate': 'Bearer realm="Flugpost"',
      })
    if (!key && !isOwnPage(c)) throw new UserError('This came from another website.', 403)
    if (!key && session.isLonger) giveCookie(c, token as string)
    c.set('session', session)
    c.set('token', token as string)
    await next()
  }

  // A whole export with its articles comes this way too.
  app.post('/api/call/:name', signedIn, sizeLimit(80_000_000), async (c) => {
    const session = c.get('session')
    const name = c.req.param('name') as CommandName
    // A window that is open since before an update still asks for it, and would not renew Home without an answer.
    if (c.req.param('name') === 'articles.sections') return c.json([])
    if (session.kind === 'device' && !allowedForKeys(name))
      throw new UserError('This needs a person who is signed in.', 403)
    const input = await c.req.json().catch(() => {
      throw new UserError('This is not JSON.')
    })
    const answer = await engine.call(
      { ...session, isForOthers: session.kind === 'device' },
      name,
      input,
    )
    return c.json(answer ?? null)
  })

  app.get('/api/events', signedIn, (c) => sendEvents(c, engine))

  app.get('/api/push-key', signedIn, (c) =>
    pushKey ? c.json({ key: pushKey }) : c.json({ error: 'Push is not set up.' }, 404),
  )

  app.all('/mcp', signedIn, sizeLimit(5_000_000), (c) =>
    answerMcp(c.req.raw, (name, input) =>
      engine.call({ ...c.get('session'), isForOthers: true, isAi: true }, name, input),
    ),
  )

  app.all('/api/*', (c) => c.json({ error: 'There is nothing at this address.' }, 404))
  return app
}

/** What an app on another device needs from its server. */
const forDevices = new Set(['sync.exchange', 'sync.lock', 'accounts.me', 'push.add', 'push.remove'])

/** A key works for reading and syncing, not for managing people, passwords, plugins or connections. */
const allowedForKeys = (name: string) => {
  const access = Object.hasOwn(commands, name) ? commands[name as CommandName].access : undefined
  return !access || forDevices.has(name)
}
