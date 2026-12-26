import { connect } from 'cloudflare:sockets'
import { DurableObject, type ObjectState, type Storage } from 'cloudflare:workers'
import {
  createEngine,
  type Db,
  type Engine,
  type Host,
  httpOver,
  registrationsFrom,
  type Value,
} from '@flugpost/core'
import { hasUsers } from '@flugpost/core/accounts'
import { migrate } from '@flugpost/core/schema'
import { readValue, writeValue } from '@flugpost/core/settings'
import { createApp } from './app.ts'
import { isWindowsDrive } from './drive.ts'
import { createHubs, type Hubs } from './hubs.ts'
import { createMailer } from './mail.ts'
import { createPush } from './push.ts'
import { resetLink } from './reset.ts'
import { answerStop } from './stopped.ts'

/**
 * Flugpost in a Cloudflare account. One object holds the database and the engine, so everything works
 * as on a server of your own, and the free plan is enough for a family or a small team.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> }
  FLUGPOST: { getByName(name: string): { fetch(request: Request): Promise<Response> } }
  FLUGPOST_SETUP_CODE?: string
  FLUGPOST_URL?: string
  /** The name of someone who lost their password. The log then shows a link for a new one. */
  FLUGPOST_RESET?: string
  SMTP_URL?: string
  MAIL_FROM?: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  DROPBOX_CLIENT_ID?: string
  MICROSOFT_CLIENT_ID?: string
}

const minute = 60_000
/** The free plan allows 50 requests to other servers in one go. */
const visitsAtOnce = 15

/** Cloudflare itself keeps connections out of private networks. */
const openMail: Host['openMail'] = async ({ host: hostname, port }) => {
  const socket = connect({ hostname, port }, { secureTransport: 'on' })
  const patience = setTimeout(() => void socket.close().catch(() => {}), 15_000)
  await socket.opened.finally(() => clearTimeout(patience))
  const reader = socket.readable.getReader()
  const writer = socket.writable.getWriter()
  return {
    send: (text) => writer.write(new TextEncoder().encode(text)),
    receive: async () => (await reader.read()).value ?? new Uint8Array(0),
    close: () => void socket.close().catch(() => {}),
  }
}

export default {
  // Files of the web app are served before this runs, see wrangler.jsonc. Only its first page is not, because Windows asks
  // there for a network drive.
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname === '/' && !isWindowsDrive(request.headers.get('user-agent')))
      return env.ASSETS.fetch(request)
    try {
      return await env.FLUGPOST.getByName('main').fetch(request)
    } catch (error) {
      // After the last row that the free plan reads on a day, the object cannot even start.
      const answer = answerStop(error)
      if (!answer) throw error
      return answer
    }
  },
}

export class Flugpost extends DurableObject<Env> {
  readonly #ready: Promise<{ engine: Engine; hubs: Hubs; app: ReturnType<typeof createApp> }>
  #isStill = false

  constructor(ctx: ObjectState, env: Env) {
    super(ctx, env)
    this.#ready = ctx.blockConcurrencyWhile(() => this.#start())
  }

  async #start() {
    const { env, ctx } = this
    const db = openObjectDb(ctx.storage)
    await migrate(db)
    const send = (url: string, init?: RequestInit) => fetch(url, init)
    const push = await createPush(db, send, env.FLUGPOST_URL)
    const http = httpOver(send)
    const hubs = await createHubs({ db, http, url: env.FLUGPOST_URL?.replace(/\/+$/, '') })
    const engine = await createEngine({
      db,
      http,
      host: {
        kind: 'server',
        visitsAtOnce,
        url: env.FLUGPOST_URL,
        fetch: send,
        openMail,
        sendMail: createMailer(env.SMTP_URL, env.MAIL_FROM),
        sendPush: push.send,
        askHub: hubs.ask,
        clouds: registrationsFrom({ ...env }),
      },
    })
    const app = createApp({
      engine,
      setupCode: env.FLUGPOST_SETUP_CODE?.trim() || (await ownSetupCode(engine)),
      pushKey: push.key,
      hubs,
      addressOf: (c) => c.req.header('cf-connecting-ip') ?? 'unknown',
    })
    if (env.FLUGPOST_RESET)
      console.log(
        // A name with a mistake must not keep the server from starting.
        await resetLink(
          engine.system,
          env.FLUGPOST_RESET,
          env.FLUGPOST_URL ?? 'https://YOUR-ADDRESS',
        ).catch((error: Error) => error.message),
      )
    if ((await ctx.storage.getAlarm()) === null) await this.#wind()
    return { engine, hubs, app }
  }

  /**
   * Sets the clock of the engine for the next minute. That counts as a written row, so it can fail once all rows of the
   * day are used up. Reading still works then, and the next request tries again.
   */
  async #wind(): Promise<void> {
    try {
      await this.ctx.storage.setAlarm(Date.now() + minute)
      this.#isStill = false
    } catch (error) {
      this.#isStill = true
      console.error('Flugpost: the clock stands still.', error)
    }
  }

  async fetch(request: Request): Promise<Response> {
    const { app, hubs } = await this.#ready
    if (this.#isStill) await this.#wind()
    const { origin, pathname } = new URL(request.url)
    // Cloudflare only lets requests in that came to an address of this account. Hubs may still know an older one.
    if (!pathname.startsWith('/api/hub/')) await hubs.learnAddress(origin)
    return app.fetch(request)
  }

  /** Cloudflare wakes the object for it, also when nobody has the page open. */
  async alarm(): Promise<void> {
    await this.#wind()
    const { engine } = await this.#ready
    try {
      await engine.tick()
      if (new Date().getUTCHours() === 3 && new Date().getUTCMinutes() === 0) await engine.prune()
    } catch (error) {
      console.error('Flugpost:', error)
    }
  }
}

/** Without a chosen code the object makes one and shows it in the log until the first account exists. */
async function ownSetupCode({ system }: Engine): Promise<string> {
  const { db } = system
  let code = await readValue<string>(db, 'server', 'secret:setup')
  if (!code) {
    code = crypto.randomUUID().slice(0, 8).toUpperCase()
    const { sql, params } = writeValue('server', 'secret:setup', code, Date.now())
    await db.run(sql, params)
  }
  if (!(await hasUsers(system))) console.log(`Flugpost is running. Setup code: ${code}`)
  return code
}

/** Cloudflare takes 100 values with a question. A search for a whole headline has more, so they come as one list. */
const askWith = ({ sql }: Storage, text: string, params: Value[] = []) => {
  if (params.length <= 100) return sql.exec(text, ...params)
  let place = 0
  return sql.exec(
    text.replace(/\?/g, () => `(?1 ->> ${place++})`),
    JSON.stringify(params),
  )
}

const openObjectDb = (storage: Storage): Db => ({
  all: async <T>(text: string, params?: Value[]) => askWith(storage, text, params).toArray() as T[],
  run: async (text, params) => {
    askWith(storage, text, params)
  },
  batch: async (statements) =>
    storage.transactionSync(() => {
      for (const { sql, params } of statements) askWith(storage, sql, params)
    }),
})
