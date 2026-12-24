import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { chunk, type Db, first, runAll } from '../db.ts'
import { newId } from '../id.ts'
import { type Choice, choiceSchema, fits, readChoice } from '../mail/choice.ts'
import type { Head } from '../mail/imap.ts'
import {
  type Account,
  cannotOpen,
  isMailServer,
  open,
  readAccounts,
  saveAccounts,
} from '../mail/post.ts'
import { newMailId } from '../mail/privacy.ts'
import { domainOf, type MailServer, providerOf, serversOf } from '../mail/servers.ts'
import { lookBack, looksAt } from '../mail/visit.ts'
import { folderName } from '../mail/words.ts'
import { removals } from '../prune.ts'
import { type FeedRow, refreshFeed } from '../refresh.ts'

/** All of this is for the person alone: no AI, plugin or script can connect a mailbox or look into one. */

const list = command({
  summary: 'List the connected mailboxes',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  run: async (context) => ({
    /** A page in the browser cannot open a mailbox. */
    isPossible: Boolean(context.host.openMail),
    /** Whoever runs the server could read what is on it. */
    isOnServer: context.host.kind === 'server',
    mailboxes: (await readAccounts(context)).map(({ id, address, user, host, port }) => ({
      id,
      address,
      user,
      server: port === 993 ? host : `${host}:${port}`,
    })),
  }),
})

const wholeAddress = 'Enter your whole email address.'
const connect = command({
  summary:
    'Connect a mailbox to read chosen emails as feeds, or enter a new password. Nothing in it is ever changed.',
  effect: 'write',
  access: 'person',
  input: z.object({
    id: z.string().optional().describe('Leave out for a new mailbox'),
    address: z
      .string()
      .trim()
      .max(200)
      .regex(/^[^@\s]+@[^@\s]+$/, wholeAddress),
    password: z.string().min(1, 'Enter the password.').max(500),
    server: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^([a-z0-9.-]+(:\d{1,5})?)?$/, 'Enter the name of a server, such as imap.example.org.')
      .optional()
      .describe('Found by itself for most mailboxes'),
    user: z.string().trim().max(200).optional().describe('Only when it is not the address'),
  }),
  async run(context, { id = newId(context.now()), address, user, ...input }) {
    const provider = providerOf(address)
    if (provider?.isClosed && !input.server)
      throw new UserError(
        `${provider.name} does not let other programs read a mailbox with a password, so Flugpost cannot connect it yet.`,
      )
    const server = input.server ? named(input.server) : await findServer(context, address)
    // Google shows an app password in four groups, and people copy the spaces between them.
    const password = provider?.needs === 'app' ? input.password.replace(/\s/g, '') : input.password
    const account: Account = {
      ...server,
      id,
      address,
      user: user || (provider?.isShort ? (address.split('@')[0] as string) : address),
      password,
    }
    ;(await open(context.host, account)).close()
    const accounts = await readAccounts(context)
    const isSame = (one: Account) => one.id === id || one.address === address
    // Whoever connects a mailbox again means the same one, and its feeds go on.
    account.id = accounts.find(isSame)?.id ?? id
    await saveAccounts(context, [...accounts.filter((one) => !isSame(one)), account])
    looks.delete(context.db)
    for (const feed of await feedsOf(context))
      if (readChoice(feed.mail)?.mailbox === account.id) await refreshFeed(context, feed)
    context.changed('connections', 'feeds')
    return { id: account.id }
  },
})

function named(text: string): MailServer {
  const [host = '', port = '993'] = text.split(':')
  return { host, port: Number(port) }
}

async function findServer({ http, host }: Context, address: string): Promise<MailServer> {
  if (!host.openMail) throw new UserError(cannotOpen)
  const known = providerOf(address)?.server
  if (known) return { host: known, port: 993 }
  const servers = await serversOf(http, domainOf(address))
  const answers = await Promise.all(servers.map((server) => isMailServer(host, server)))
  const found = servers.find((_, index) => answers[index])
  if (found) return found
  throw new UserError(
    `No mail server was found for ${domainOf(address)}. Enter its name, which your mail provider can tell you.`,
    404,
  )
}

async function accountOf(context: Context, id: string): Promise<Account> {
  const account = (await readAccounts(context)).find((one) => one.id === id)
  if (!account) throw new UserError('This mailbox is no longer connected.', 404)
  return account
}

const folders = command({
  summary: 'List the folders of a mailbox',
  effect: 'read',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const mailbox = await open(context.host, await accountOf(context, id))
    try {
      const found = await mailbox.folders()
      const isInbox = ({ id: name }: { id: string }) => name.toUpperCase() === 'INBOX'
      return [...found.filter(isInbox), ...found.filter((folder) => !isInbox(folder))]
    } finally {
      mailbox.close()
    }
  },
})

/** Someone who chooses emails changes their mind with every letter. The mail server is not asked each time. */
const looks = new WeakMap<Db, Map<string, { at: number; heads: Promise<Head[]> }>>()
const freshFor = 5 * 60_000

/** The newest emails of a folder. With words to look for, those that the server finds among the older ones. */
async function headsOf(context: Context, choice: Choice, isBack = false): Promise<Head[]> {
  const { db, userId, now } = context
  const { mailbox: id, folder } = choice
  const newest = isBack ? await headsOf(context, choice) : []
  const account = await accountOf(context, id)
  const known = looks.get(db) ?? new Map<string, { at: number; heads: Promise<Head[]> }>()
  looks.set(db, known)
  for (const [key, { at }] of known) if (at < now() - freshFor) known.delete(key)
  const key = JSON.stringify([userId, isBack ? choice : [id, folder]])
  const old = known.get(key)
  if (old) return old.heads
  const load = async () => {
    const mailbox = await open(context.host, account)
    try {
      const { count } = await mailbox.open(folder)
      if (isBack) return await lookBack(mailbox, choice, newest)
      return await mailbox.heads({ newest: looksAt, count })
    } finally {
      mailbox.close()
    }
  }
  const heads = load()
  known.set(key, { at: now(), heads })
  heads.catch(() => known.delete(key))
  return heads
}

const shown = 5
const byDate = (a: Head, b: Head) => b.arrivedAt - a.arrivedAt

const look = command({
  summary: 'Show which of the newest emails fit a choice, and who sent emails to this folder',
  effect: 'read',
  access: 'person',
  input: choiceSchema,
  async run(context, choice) {
    const newest = (await headsOf(context, choice)).toSorted(byDate)
    const senders = Map.groupBy(newest, ({ from }) => from.address)
    const found = newest.filter((head) => fits(choice, head))
    if (found.length < shown && newest.length >= looksAt)
      found.push(
        ...(await headsOf(context, choice, true))
          .filter((head) => fits(choice, head))
          .toSorted(byDate),
      )
    return {
      /** Those who wrote last come first. */
      senders: [...senders].map(([address, all]) => ({
        address,
        name: all.find(({ from }) => from.name)?.from.name ?? '',
        count: all.length,
      })),
      emails: found.slice(0, shown).map(({ subject, from, arrivedAt }) => ({
        subject,
        from: from.name || from.address,
        arrivedAt,
      })),
      found: found.length,
    }
  },
})

const follow = command({
  summary: 'Make a feed of chosen emails, or change which emails a feed has',
  effect: 'write',
  access: 'person',
  input: choiceSchema.extend({
    id: z.string().optional().describe('The feed to change. Leave out for a new one.'),
    name: z.string().trim().max(200).optional(),
    folderId: z.string().nullish().describe('The folder in Flugpost for a new feed'),
  }),
  async run(context, { id: known, name, folderId, ...choice }) {
    const { db, userId, now, changed } = context
    // Nothing is made or removed when the mailbox or the folder cannot be opened.
    await headsOf(context, choice)
    const mail = JSON.stringify(choice)
    const id = known ?? newMailId()
    if (known) {
      if (!(await feedsOf(context)).some((feed) => feed.id === known))
        throw new UserError('This feed does not come from a mailbox.', 404)
      // The feed begins anew, so nothing in it is news. What was read already comes back as read.
      await db.batch([
        {
          sql: 'UPDATE feeds SET mail = ?, etag = NULL, fetched_at = NULL WHERE id = ?',
          params: [mail, known],
        },
        {
          sql: 'UPDATE subscriptions SET added_at = ?, updated_at = ? WHERE user_id = ? AND feed_id = ?',
          params: [now(), now(), userId, known],
        },
      ])
      await forget(context, known)
    } else
      await db.batch([
        {
          sql: 'INSERT INTO feeds (id, url, fetch_url, title, mail) VALUES (?, ?, ?, ?, ?)',
          params: [id, id.replace('-', ':'), '', name || usualName(choice), mail],
        },
        {
          sql: 'INSERT INTO subscriptions (user_id, feed_id, folder_id, added_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          params: [userId, id, folderId ?? null, now(), now()],
        },
      ])
    const feed = await first<FeedRow>(db, 'SELECT * FROM feeds WHERE id = ?', [id])
    if (feed) await refreshFeed(context, feed)
    changed('feeds', 'articles')
    return { id }
  },
})

const usualName = ({ from, subject, folder }: Pick<Choice, 'from' | 'subject' | 'folder'>) =>
  from[0] ?? subject[0] ?? folderName(folder)

const feedsOf = ({ db, userId }: Context) =>
  db.all<FeedRow>(
    `SELECT f.* FROM feeds f JOIN subscriptions s ON s.feed_id = f.id WHERE s.user_id = ? AND f.mail IS NOT NULL`,
    [userId],
  )

/** Removes the emails of a feed that the person did not keep. Returns whether there are others. */
async function forget({ db, userId }: Context, feedId: string): Promise<boolean> {
  const articles = await db.all<{ id: string; isKept: number }>(
    `SELECT a.id, m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL AS isKept FROM articles a
      LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.feed_id = ?`,
    [userId, feedId],
  )
  const others = articles.filter(({ isKept }) => !isKept).map(({ id }) => id)
  await runAll(db, chunk(others).flatMap(removals))
  return others.length < articles.length
}

const disconnect = command({
  summary:
    'Disconnect a mailbox. Forgets its password, its feeds and their emails, except for those with a bookmark or note.',
  effect: 'danger',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId, now, changed } = context
    const accounts = await readAccounts(context)
    await saveAccounts(
      context,
      accounts.filter((one) => one.id !== id),
    )
    looks.delete(db)
    for (const feed of await feedsOf(context)) {
      if (readChoice(feed.mail)?.mailbox !== id) continue
      const isKept = await forget(context, feed.id)
      await db.batch([
        ...['notices', 'ai_texts', 'marks'].map((table) => ({
          sql: `DELETE FROM ${table} WHERE user_id = ? AND article_id LIKE ?
            AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = article_id)`,
          params: [userId, `${feed.id}-%`],
        })),
        isKept
          ? {
              sql: 'UPDATE subscriptions SET deleted = 1, updated_at = ? WHERE user_id = ? AND feed_id = ?',
              params: [now(), userId, feed.id],
            }
          : { sql: 'DELETE FROM feeds WHERE id = ?', params: [feed.id] },
        { sql: 'UPDATE feeds SET mail = NULL WHERE id = ?', params: [feed.id] },
      ])
    }
    changed('feeds', 'articles', 'notices', 'connections')
  },
})

export const mailCommands = {
  'mail.list': list,
  'mail.connect': connect,
  'mail.folders': folders,
  'mail.look': look,
  'mail.follow': follow,
  'mail.disconnect': disconnect,
}
