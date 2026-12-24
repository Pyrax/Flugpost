import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const yes = (value: string | undefined) => /^(1|yes|true|on)$/i.test(value ?? '')
const no = (value: string) => /^(0|no|false|off)$/i.test(value)

const list = (value = '') =>
  value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)

/** Tells about a mistake at the start, because later it would only show as something that does not work. */
function check(name: string, value: string | undefined, isRight: boolean, wish: string) {
  if (value && !isRight) throw new Error(`${name}=${value} does not work. ${wish}`)
}

/** Everything an administrator can choose. All of it is optional and explained in docs/self-hosting.md. */
export const readConfig = (env: NodeJS.ProcessEnv = process.env) => {
  const host = env.HOST ?? '0.0.0.0'
  const isLocal = ['127.0.0.1', '::1', 'localhost'].includes(host)
  const port = Number(env.PORT || 4400)
  const isWeb = /^https?:\/\/[^\s/]+/.test(env.FLUGPOST_URL ?? '')
  const allow = env.FLUGPOST_ALLOW_PRIVATE_NETWORK
  check('PORT', env.PORT, port > 0 && port < 65_536, 'Use a number such as 4400.')
  check('FLUGPOST_URL', env.FLUGPOST_URL, isWeb, 'Use an address such as https://news.example.org.')
  // It holds a password, so it is not repeated.
  if (env.SMTP_URL && !/^smtps?:\/\/\S+$/.test(env.SMTP_URL))
    throw new Error('SMTP_URL has to look like smtps://name:password@mail.example.org.')
  return {
    host,
    port,
    /** In a container the computer may open another port than the one inside. */
    outsidePort: Number(env.OUTSIDE_PORT) || port,
    // Beside the server and not where the command was typed, so that a backup finds the same place.
    data: resolve(env.FLUGPOST_DATA ?? fileURLToPath(new URL('../data', import.meta.url))),
    web: env.FLUGPOST_WEB && resolve(env.FLUGPOST_WEB),
    /** The address people open, such as https://news.example.org. Used in e-mails and for push. */
    url: env.FLUGPOST_URL?.replace(/\/+$/, ''),
    /** The first account needs this code, so nobody else can take over a new server. */
    setupCode:
      env.FLUGPOST_SETUP_CODE?.trim() ||
      (isLocal ? undefined : randomBytes(4).toString('hex').toUpperCase()),
    /** Yes for all of it, or the hosts that members may use. */
    allowPrivate: yes(allow) || list(allow?.toLowerCase()).filter((host) => !no(host)),
    /** Behind a proxy the address of the visitor is in X-Forwarded-For. */
    trustProxy: yes(env.FLUGPOST_TRUST_PROXY),
    folder: env.FLUGPOST_FOLDER && resolve(env.FLUGPOST_FOLDER),
    programs: list(env.FLUGPOST_PROGRAMS),
    mail: { url: env.SMTP_URL, from: env.MAIL_FROM },
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET }
        : undefined,
  }
}
export type Config = ReturnType<typeof readConfig>
