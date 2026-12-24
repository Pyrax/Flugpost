import { type Context, type Host, UserError } from '../context.ts'
import { readValue, saveValue } from '../settings.ts'
import { type Mailbox, openMailbox } from './imap.ts'
import type { MailServer } from './servers.ts'
import { inTime, Lines } from './wire.ts'

/** What it takes to open a mailbox. The key of the setting keeps it on this device, see `isPrivate` in snapshot.ts. */
export interface Account extends MailServer {
  id: string
  address: string
  user: string
  password: string
}

const key = 'secret:mail'

export const readAccounts = async ({ db, userId }: Pick<Context, 'db' | 'userId'>) =>
  (await readValue<Account[]>(db, userId, key)) ?? []

export const saveAccounts = (context: Context, accounts: Account[]) =>
  saveValue(context, key, accounts)

export const cannotOpen =
  'Only the apps and a server of your own can open a mailbox. A page in the browser cannot.'

/** Signs in. Whatever goes wrong, the error says it in words for people, and never repeats the password. */
export async function open(host: Host, account: Omit<Account, 'id' | 'address'>): Promise<Mailbox> {
  if (!host.openMail) throw new UserError(cannotOpen)
  const { host: name, port, user, password } = account
  const wire = await inTime(host.openMail({ host: name, port }), 20_000).catch((error) => {
    if (error instanceof UserError) throw error
    throw new UserError(reason(String(Object(error).message ?? error), name))
  })
  return openMailbox(wire, user, password).catch((error) => {
    throw error instanceof UserError ? error : new UserError(lost)
  })
}

/** Whether a mail server says hello there. It hears nothing about the person. */
export async function isMailServer({ openMail }: Host, server: MailServer): Promise<boolean> {
  if (!openMail) throw new UserError(cannotOpen)
  const opening = openMail(server)
  try {
    const wire = await inTime(opening, 8000)
    const [line] = await inTime(new Lines(wire).next(), 8000)
    return /^\* OK\b/i.test(String(line))
  } catch {
    return false
  } finally {
    void opening.then((wire) => wire.close()).catch(() => {})
  }
}

const lost = 'The connection to the mail server broke off.'

const reason = (problem: string, server: string) =>
  /certificate|CERT_|self.signed|UnknownIssuer|altname/i.test(problem)
    ? `${server} cannot prove that it is this server, so it gets no password.`
    : `The mail server ${server} could not be reached.`

/** Opens each mailbox once for all feeds that are read from it. They take turns, because a mailbox has one open folder. */
export interface Post {
  use<T>(owner: string, account: Account, work: (mailbox: Mailbox) => Promise<T>): Promise<T>
  close(): void
}

export function openPost(host: Host): Post {
  const lines = new Map<string, { last: Promise<unknown>; opening?: Promise<Mailbox> }>()
  const leave = (opening?: Promise<Mailbox>) =>
    void opening?.then((mailbox) => mailbox.close()).catch(() => {})
  return {
    use(owner, account, work) {
      const name = `${owner} ${account.id}`
      const line = lines.get(name) ?? { last: Promise.resolve() }
      lines.set(name, line)
      const mine = line.last.then(async () => {
        line.opening ??= open(host, account)
        const { opening } = line
        // A refused password is not tried again for every feed. Some providers lock a mailbox after a few times.
        const mailbox = await opening
        try {
          return await work(mailbox)
        } catch (error) {
          // Nobody knows what this connection still has to say. The next feed gets a new one.
          line.opening = undefined
          leave(opening)
          throw error instanceof UserError ? error : new UserError(lost)
        }
      })
      line.last = mine.catch(() => {})
      return mine
    },
    close() {
      for (const { opening } of lines.values()) leave(opening)
      lines.clear()
    },
  }
}
