import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { networkInterfaces, tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEngine, type Host, httpOver, UserError } from '@flugpost/core'
import { hasUsers } from '@flugpost/core/accounts'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { serve } from '@hono/node-server'
import { getConnInfo } from '@hono/node-server/conninfo'
import { serveStatic } from '@hono/node-server/serve-static'
import nodemailer from 'nodemailer'
import { createApp } from './app.ts'
import { type Config, readConfig } from './config.ts'
import { createFetch } from './network.ts'
import { createPush } from './push.ts'

const config = readConfig()
await mkdir(config.data, { recursive: true })
const db = openNodeDb(join(config.data, 'flugpost.db'))
const push = await openPush()

/** The settings table must exist before the keys for push can be read, so this waits for the engine. */
async function openPush() {
  const { migrate } = await import('@flugpost/core/schema')
  await migrate(db)
  return createPush(db, config.url?.startsWith('https:') ? config.url : undefined)
}

const send = createFetch(config.allowPrivate)
const host: Host = {
  kind: 'server',
  fetch: send,
  files: config.folder ? filesBelow(config.folder) : undefined,
  runProgram: config.programs.length > 0 ? programs(config.programs) : undefined,
  google: config.google,
  sendMail: mailer(config),
  sendPush: push.send,
}
const engine = await createEngine({ db, http: httpOver(send), host })

const app = createApp({
  engine,
  setupCode: config.setupCode,
  pushKey: push.key,
  addressOf: (c) =>
    (config.trustProxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) ||
    getConnInfo(c).remote.address ||
    'unknown',
})

const web =
  config.web ??
  ['../../web/dist', '../web', '../../../web/dist']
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

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, async () => {
  const address =
    config.url ??
    `http://${config.host === '0.0.0.0' ? localAddress() : config.host}:${config.port}`
  if (await hasUsers(engine.system)) console.log(`Flugpost is running at ${address}`)
  else if (config.setupCode)
    console.log(
      `\n  Flugpost is running. Create the first account here:\n\n  ${address}/#/setup/${config.setupCode}\n\n  Setup code: ${config.setupCode}\n`,
    )
  else console.log(`Flugpost is running. Create the first account at ${address}`)
})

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

function localAddress(): string {
  const found = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && !entry.internal && entry.family === 'IPv4')
  return existsSync('/.dockerenv') || !found ? 'localhost' : found.address
}

function mailer({ mail }: Config): Host['sendMail'] {
  if (!mail) return undefined
  const transport = nodemailer.createTransport(mail.url)
  return async (to, { subject, text, html }) => {
    await transport.sendMail({ from: mail.from, to, subject, text, html })
  }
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
      await mkdir(dirname(file), { recursive: true })
      // Other programs watch the folder, so they must never see half a file.
      await writeFile(`${file}.part`, content)
      await rename(`${file}.part`, file)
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

/** Runs an AI program of the administrator in an empty folder, without the secrets of this server. */
function programs(allowed: string[]): NonNullable<Host['runProgram']> {
  return async (program, args, input) => {
    if (!allowed.includes(program)) throw new UserError(`This server does not run ${program}.`)
    const folder = await mkdtemp(join(tmpdir(), 'flugpost-'))
    const { SMTP_URL: _, GOOGLE_CLIENT_SECRET: __, FLUGPOST_SETUP_CODE: ___, ...env } = process.env
    try {
      return await new Promise<string>((done, fail) => {
        const child = execFile(
          program,
          args,
          { cwd: folder, env, timeout: 300_000, maxBuffer: 20_000_000 },
          (error, stdout, stderr) =>
            error
              ? fail(new UserError(stderr.trim().slice(0, 300) || `${program} failed.`))
              : done(stdout),
        )
        child.stdin?.end(input)
      })
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }
}
