import { type Context, type Host, UserError } from '../context.ts'
import { isUntrusted } from '../http.ts'
import { readValue, saveValue } from '../settings.ts'
import { type Mailbox, openMailbox } from './imap.ts'
import type { MailServer } from './servers.ts'
import { inTime, Lines, NoServer, TooLate, type Wire } from './wire.ts'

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

async function connect({ openMail }: Host, { host, port }: MailServer): Promise<Wire> {
  if (!openMail) throw new UserError(cannotOpen)
  const opening = openMail({ host, port })
  return inTime(opening, 20_000).catch((error) => {
    closeLater(opening)
    if (error instanceof UserError) throw error
    throw problemWith(host, String(Object(error).message ?? error))
  })
}

/** Signs in. Whatever goes wrong, the error says it in words for people, and never repeats the password. */
export async function open(host: Host, account: Omit<Account, 'id' | 'address'>): Promise<Mailbox> {
  const { user, password } = account
  const again = () => connect(host, account)
  const wire = await again()
  return inTime(openMailbox(wire, user, password, again), 45_000).catch((error) => {
    wire.close()
    throw inWords(error)
  })
}

const closeLater = (opening: Promise<Wire>) =>
  void opening.then((wire) => wire.close()).catch(() => {})

/** Opens a mailbox for one piece of work. */
export async function withMailbox<T>(
  host: Host,
  account: Account,
  work: (mailbox: Mailbox) => Promise<T>,
): Promise<T> {
  const mailbox = await open(host, account)
  try {
    return await inTime(work(mailbox), 60_000)
  } catch (error) {
    throw inWords(error)
  } finally {
    mailbox.close()
  }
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
    closeLater(opening)
  }
}

/** What a connection says at its end is only for programmers. */
const inWords = (error: unknown): UserError =>
  error instanceof UserError ? error : new NoServer('The connection to the mail server broke off.')

const problemWith = (server: string, problem: string) =>
  isUntrusted(problem)
    ? new UserError(`${server} cannot prove that it is this server, so it gets no password.`)
    : new NoServer(`The mail server ${server} could not be reached.`)

/** Even a slow phone is done by then with the first emails of a feed. All others wait for it. */
const longest = 8 * 60_000

/** Opens each mailbox once for all feeds that are read from it. They take turns, because a mailbox has one open folder. */
export interface Post {
  use<T>(owner: string, account: Account, work: (mailbox: Mailbox) => Promise<T>): Promise<T>
  close(): void
}

export function openPost(host: Host, now: () => number): Post {
  const lines = new Map<
    string,
    { last: Promise<unknown>; opening?: Promise<Mailbox>; account?: string; used: number }
  >()
  const leave = (opening?: Promise<Mailbox>) =>
    void opening?.then((mailbox) => mailbox.close()).catch(() => {})
  return {
    use(owner, account, work) {
      const name = `${owner} ${account.id}`
      const line = lines.get(name) ?? { last: Promise.resolve(), used: 0 }
      lines.set(name, line)
      const mine = line.last.then(async () => {
        // A refused password is not tried again for every feed. Some providers lock a mailbox after a few times.
        const same = JSON.stringify(account)
        // An iPhone may have stood still for hours since the last one, and no server waits that long.
        if (line.account !== same || now() - line.used > 5 * 60_000) {
          leave(line.opening)
          line.opening = undefined
          line.account = same
        }
        line.opening ??= open(host, account)
        line.used = now()
        const { opening } = line
        const mailbox = await opening
        try {
          const done = await inTime(work(mailbox), longest)
          if (mailbox.isLost) {
            leave(opening)
            line.opening = undefined
          }
          return done
        } catch (error) {
          leave(opening)
          // Nobody knows what this connection still has to say, so the next feed gets a new one. But a server that keeps
          // everyone waiting is not asked again.
          line.opening = error instanceof TooLate ? Promise.reject(error) : undefined
          line.opening?.catch(() => {})
          throw inWords(error)
        } finally {
          line.used = now()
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
