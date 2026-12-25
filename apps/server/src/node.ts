import { existsSync } from 'node:fs'
import {
  access,
  chmod,
  constants,
  mkdir,
  readdir,
  readFile,
  rename,
  writeFile,
} from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEngine, type Host, httpOver, UserError } from '@flugpost/core'
import { hasUsers } from '@flugpost/core/accounts'
import { storageTrouble } from '@flugpost/core/db'
import { fieldsOf } from '@flugpost/core/fields'
import { migrate } from '@flugpost/core/schema'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { type HttpBindings, serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { createApp } from './app.ts'
import { readConfig } from './config.ts'
import { createHubs } from './hubs.ts'
import { createMailer } from './mail.ts'
import { createFetch, createMailDoor } from './network.ts'
import { isInstalled, programs } from './programs.ts'
import { createPush } from './push.ts'
import { resetLink } from './reset.ts'
import { restore } from './restore.ts'

const config = read()
const file = join(config.data, 'flugpost.db')

// node server.js reset NAME      for an administrator who is locked out
// node server.js backup FILE     while the server runs
// node server.js restore FILE    while it does not run
const [task, value = ''] = process.argv.slice(2)
if (task === 'restore') {
  await mkdir(config.data, { recursive: true })
  const isRunning = await fetch(`http://127.0.0.1:${config.port}/api/health`).then(
    ({ ok }) => ok,
    () => false,
  )
  if (isRunning) stop('The server is running. Stop it first.')
  console.log(await restore(value, file).catch((error: Error) => stop(error.message)))
  process.exit(0)
}
// A task on a new, empty database would look like a success.
if (task && !existsSync(file))
  stop(`There is no database at ${file}. Set FLUGPOST_DATA to the folder that the server uses.`)

await mkdir(config.data, { recursive: true })
const db = open()
// It holds the keys of connected services, so other accounts of this computer cannot read it.
await chmod(file, 0o600).catch(() => {})
if (config.folder)
  await access(config.folder, constants.W_OK).catch(() =>
    console.warn(
      `Flugpost cannot write into ${config.folder} (FLUGPOST_FOLDER). Create the folder and give it to the user of the server.`,
    ),
  )
// The keys for push are in the database, so its tables must exist first.
await migrate(db).catch(explain)

for (const name of config.programs)
  if (!isInstalled(name)) console.warn(`Flugpost cannot find ${name} (FLUGPOST_PROGRAMS).`)

const send = createFetch(config.allowPrivate)
const push = await createPush(db, send, config.url)
const http = httpOver(send)
let isWaking = false
/** Several messages often come at once, and then one round visits all of their feeds. */
const wake = () => {
  if (isWaking) return
  isWaking = true
  setTimeout(() => {
    isWaking = false
    void work()
  }, 1_000)
}
// Without its address, nobody on the internet can tell this server anything.
const hubs = config.url ? await createHubs({ db, http, url: config.url, wake }) : undefined
const host: Host = {
  kind: 'server',
  url: config.url,
  fetch: send,
  files: config.folder ? filesBelow(config.folder) : undefined,
  runProgram: config.programs.length > 0 ? programs(config.programs) : undefined,
  clouds: config.clouds,
  openMail: createMailDoor(config.allowPrivate),
  sendMail: createMailer(config.mail.url, config.mail.from),
  sendPush: push.send,
  askHub: hubs?.ask,
}
const engine = await createEngine({ db, http, host })

if (task) await runTask()

const app = createApp({
  engine,
  setupCode: config.setupCode,
  pushKey: push.key,
  hubs,
  addressOf: (c) =>
    (config.trustProxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) ||
    getConnInfo(c).remote.address ||
    'unknown',
})

const web = ['../../web/dist', '../web']
  .map((path) => fileURLToPath(new URL(path, import.meta.url)))
  .find((path) => existsSync(join(path, 'index.html')))
if (web) {
  const root = relative(process.cwd(), web) || '.'
  app.use(
    '*',
    serveStatic({
      root,
      onFound: (path, c) => {
        c.header(
          'Cache-Control',
          path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
        )
      },
    }),
  )
}
app.notFound((c) =>
  c.text(
    web ? 'There is nothing at this address.' : 'The web app is not built. Run pnpm build.',
    404,
  ),
)

// Its answers are mostly text, so a phone far from home waits for a fraction of it.
const outside = new Hono<{ Bindings: HttpBindings }>()
outside.use(compress())
outside.all('*', (c) => app.fetch(c.req.raw, c.env))

const server = serve(
  { fetch: outside.fetch, port: config.port, hostname: config.host },
  async () => {
    const address =
      config.url ??
      `http://${config.host === '0.0.0.0' ? localAddress() : config.host}:${config.outsidePort}`
    if (await hasUsers(engine.system)) console.log(`Flugpost is running at ${address}`)
    else if (config.setupCode)
      console.log(
        `\n  Flugpost is running. Create the first account here:\n\n  ${address}/#/setup/${config.setupCode}\n\n  Setup code: ${config.setupCode}\n`,
      )
    else console.log(`Flugpost is running. Create the first account at ${address}`)
  },
)

server.on('error', (error: NodeJS.ErrnoException) =>
  stop(
    error.code === 'EADDRINUSE'
      ? `Port ${config.port} is in use. Choose another one with PORT.`
      : `The server cannot open port ${config.port}. ${error.message}`,
  ),
)

const work = () => engine.tick().catch((error) => console.error('Flugpost:', error))
const clean = () => engine.prune().catch((error) => console.error('Flugpost:', error))
setTimeout(work, 3_000)
setInterval(work, 60_000)
setTimeout(clean, 120_000)
setInterval(clean, 86_400_000)

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    server.close()
    // Open windows keep their connection for news, so the server does not wait for them.
    setTimeout(() => {
      db.close()
      process.exit(0)
    }, 300).unref()
    if ('closeAllConnections' in server) server.closeAllConnections()
  })

function read() {
  try {
    return readConfig()
  } catch (error) {
    return stop((error as Error).message)
  }
}

function open() {
  try {
    return openNodeDb(file)
  } catch (error) {
    return explain(error)
  }
}

function explain(error: unknown): never {
  if (storageTrouble(error) === 'damaged')
    stop(
      `The database at ${file} is damaged. To bring a backup back, run the server once with: restore FILE. The damaged file is kept.`,
    )
  throw error
}

function stop(problem: string): never {
  console.error(problem)
  process.exit(1)
}

async function runTask(): Promise<void> {
  if (task === 'reset')
    console.log(
      await resetLink(
        engine.system,
        value,
        config.url ?? `http://localhost:${config.outsidePort}`,
      ).catch((error: Error) => stop(error.message)),
    )
  else if (task === 'backup') {
    const target = resolve(value || 'flugpost-backup.db')
    if (existsSync(target)) stop(`${target} exists already. Choose another name.`)
    if (!existsSync(dirname(target)))
      stop(`There is no folder ${dirname(target)}. Create it first.`)
    await db.run('VACUUM INTO ?', [target])
    await chmod(target, 0o600).catch(() => {})
    const [saved] = await db.all<{ people: number; articles: number }>(
      'SELECT (SELECT count(*) FROM users) AS people, (SELECT count(*) FROM articles) AS articles',
    )
    console.log(`Saved in ${target}. Accounts: ${saved?.people}, articles: ${saved?.articles}`)
  } else stop(`There is no task named ${task}. There are: reset NAME, backup FILE, restore FILE`)
  process.exit(0)
}

function localAddress(): string {
  const found = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && !entry.internal && entry.family === 'IPv4')
  return existsSync('/.dockerenv') || !found ? 'localhost' : found.address
}

/** Files for Obsidian and other programs. Nothing outside the folder of the administrator can be reached. */
function filesBelow(root: string): NonNullable<Host['files']> {
  const place = (...parts: string[]) => {
    const path = resolve(root, ...parts.map((part) => part.replace(/^\/+/, '')))
    if (path !== root && !path.startsWith(root + sep))
      throw new UserError('This folder is outside of the shared one.')
    return path
  }
  return {
    read: (folder, path) => readFile(place(folder, path), 'utf8').catch(() => undefined),
    async write(folder, path, content) {
      const file = place(folder, path)
      try {
        await mkdir(dirname(file), { recursive: true })
        // Other programs watch the folder, so they must never see half a file.
        await writeFile(`${file}.part`, content)
        await rename(`${file}.part`, file)
      } catch (error) {
        // The reason names places on the server, which are for its administrator alone.
        console.error('Flugpost: a file could not be written.', error)
        const isFull = fieldsOf(error).code === 'ENOSPC'
        throw new UserError(
          isFull
            ? 'The disk of the server is full. Its administrator has to free some space.'
            : 'The server cannot write into this folder. Choose another one, or ask its administrator to allow it.',
        )
      }
    },
    async list(folder) {
      const top = place(folder)
      const entries = await readdir(top, { recursive: true, withFileTypes: true }).catch(() => [])
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => relative(top, join(entry.parentPath, entry.name)).split(sep).join('/'))
    },
  }
}
