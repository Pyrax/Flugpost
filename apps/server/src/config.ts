import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const yes = (value: string | undefined) => /^(1|yes|true|on)$/i.test(value ?? '')

/** Everything an administrator can choose. All of it is optional and explained in docs/self-hosting.md. */
export const readConfig = (env: NodeJS.ProcessEnv = process.env) => {
  const host = env.HOST ?? '0.0.0.0'
  const isLocal = ['127.0.0.1', '::1', 'localhost'].includes(host)
  return {
    host,
    port: Number(env.PORT ?? 4400),
    // Beside the server and not where the command was typed, so that a backup finds the same place.
    data: resolve(env.FLUGPOST_DATA ?? fileURLToPath(new URL('../data', import.meta.url))),
    web: env.FLUGPOST_WEB && resolve(env.FLUGPOST_WEB),
    /** The address people open, such as https://news.example.org. Used in e-mails and for push. */
    url: env.FLUGPOST_URL?.replace(/\/+$/, ''),
    /** The first account needs this code, so nobody else can take over a new server. */
    setupCode:
      env.FLUGPOST_SETUP_CODE?.trim() ||
      (isLocal ? undefined : randomBytes(4).toString('hex').toUpperCase()),
    allowPrivate: yes(env.FLUGPOST_ALLOW_PRIVATE_NETWORK),
    /** Behind a proxy the address of the visitor is in X-Forwarded-For. */
    trustProxy: yes(env.FLUGPOST_TRUST_PROXY),
    folder: env.FLUGPOST_FOLDER && resolve(env.FLUGPOST_FOLDER),
    programs: (env.FLUGPOST_PROGRAMS ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
    mail: { url: env.SMTP_URL, from: env.MAIL_FROM },
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }
        : undefined,
  }
}
export type Config = ReturnType<typeof readConfig>
