import { z } from 'zod'
import { pasted } from '../address.ts'
import { forgetDraft } from '../ai/draft.ts'
import { asideChanges } from '../aside.ts'
import { type Context, command, UserError } from '../context.ts'
import { chunk, type Db, runAll } from '../db.ts'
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
  withMailbox,
} from '../mail/post.ts'
import { newMailId } from '../mail/privacy.ts'
import { domainOf, type MailServer, providerOf, serversOf } from '../mail/servers.ts'
import { atFirst, lookBack, looksAt, stillFits } from '../mail/visit.ts'
import { folderName } from '../mail/words.ts'
import { removals } from '../prune.ts'
import { isReachable } from '../readers.ts'
import { changeFeed } from '../refresh.ts'
import type { FeedRow } from '../visits.ts'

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
    password: z.string().max(500).transform(pasted).pipe(z.string().min(1, 'Enter the password.')),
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
    const isSame = (one: Account) => one.address.toLowerCase() === address.toLowerCase()
    // Whoever connects a mailbox again means the same one, and its feeds go on.
    const old = accounts.find((one) => one.id === id) ?? accounts.find(isSame)
    account.id = old?.id ?? id
    await saveAccounts(context, [...accounts.filter((one) => one !== old), account])
    looks.delete(context.db)
    for (const { id: feed } of await feedsOf(context, account.id, 'followed'))
      await changeFeed(context, feed, async () => true)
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
    const found = await withMailbox(context.host, await accountOf(context, id), (mailbox) =>
      mailbox.folders(),
    )
    const isInbox = ({ id: name }: { id: string }) => name.toUpperCase() === 'INBOX'
    return [...found.filter(isInbox), ...found.filter((folder) => !isInbox(folder))]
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
  const heads = withMailbox(context.host, account, async (mailbox) => {
    const { count } = await mailbox.open(folder)
    if (isBack) return await lookBack(mailbox, choice, newest)
    return await mailbox.heads({ newest: looksAt, count })
  })
  known.set(key, { at: now(), heads })
  heads.catch(() => known.delete(key))
  return heads
}

const shown = 5
const byDate = (a: Head, b: Head) => b.sentAt - a.sentAt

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
    const isUnknown = (from: string) =>
      ![...newest, ...found].some((head) => fits({ from: [from], subject: [] }, head))
    return {
      /** Those who wrote last come first. */
      senders: [...senders].map(([address, all]) => ({
        address,
        name: all.find(({ from }) => from.name)?.from.name ?? '',
        count: all.length,
      })),
      /** What was asked for under `from` and stands for nobody who wrote lately. */
      unknown: choice.from.filter(isUnknown),
      emails: found.slice(0, shown).map(({ subject, from, sentAt }) => ({
        subject,
        from: from.name || from.address,
        sentAt,
      })),
      found: found.length,
      /** So many of them become the first articles of the feed. */
      atFirst,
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
    const mail = JSON.stringify(choice)
    const old = known && (await feedsOf(context)).find((feed) => feed.id === known)
    if (known && !old) throw new UserError('This feed does not come from a mailbox.', 404)
    if (old && old.mail === mail) return { id: old.id }
    // Nothing is made or removed when the mailbox or the folder cannot be opened.
    await assertThere(context, choice)
    const id = known ?? newMailId()
    await changeFeed(context, id, async () => {
      if (old) await choose(context, id, readChoice(old.mail), choice)
      else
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
      return true
    })
    changed('feeds', 'articles', 'notices')
    // Emails that do not fit the new choice are gone.
    if (old) changed('lists')
    return { id }
  },
})

/** Asks the server, because what someone looked at a minute ago does not tell whether the phone is online now. */
async function assertThere(context: Context, { mailbox, folder }: Choice): Promise<void> {
  await withMailbox(context.host, await accountOf(context, mailbox), (opened) =>
    opened.open(folder),
  )
}

/** Gives a feed another choice of emails. Those that fit it too stay, also when the mailbox no longer has them. */
async function choose(context: Context, id: string, old: Choice | undefined, choice: Choice) {
  const { db, userId, now } = context
  const isSamePlace = old?.mailbox === choice.mailbox && old.folder === choice.folder
  await forget(context, id, (email) => isSamePlace && stillFits(choice, email))
  await db.batch([
    // The next visit is the first one again, and that takes older articles for read unless there is a mark.
    {
      sql: `INSERT INTO marks (user_id, article_id, read, updated_at) SELECT ?, id, 0, 0 FROM articles WHERE feed_id = ?
        ON CONFLICT DO NOTHING`,
      params: [userId, id],
    },
    {
      sql: 'UPDATE feeds SET mail = ?, etag = NULL, fetched_at = NULL WHERE id = ?',
      params: [JSON.stringify(choice), id],
    },
    // The feed begins anew, so nothing in it is news. What was read already comes back as read.
    {
      sql: 'UPDATE subscriptions SET added_at = ?, updated_at = ? WHERE user_id = ? AND feed_id = ?',
      params: [now(), now(), userId, id],
    },
  ])
}

const usualName = ({ from, subject, folder }: Pick<Choice, 'from' | 'subject' | 'folder'>) =>
  from[0] ?? subject[0] ?? folderName(folder)

/** The feeds that are read from a mailbox, or from any. */
async function feedsOf({ db, userId }: Context, mailbox?: string, which?: 'followed') {
  const feeds = await db.all<Pick<FeedRow, 'id' | 'mail'>>(
    `SELECT f.id, f.mail FROM feeds f JOIN subscriptions s ON s.feed_id = f.id
      WHERE s.user_id = ? AND f.mail IS NOT NULL ${which ? 'AND s.deleted = 0' : ''}`,
    [userId],
  )
  return mailbox ? feeds.filter(({ mail }) => readChoice(mail)?.mailbox === mailbox) : feeds
}

/** Removes the emails of a feed that the person did not keep, and all that was said about them. */
async function forget(
  { db, userId }: Context,
  feedId: string,
  stays: (email: { guid: string; author: string | null }) => boolean = () => false,
): Promise<{ isEmpty: boolean }> {
  const articles = await db.all<{
    id: string
    guid: string
    author: string | null
    isKept: number
  }>(
    `SELECT a.id, a.guid, a.author, m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL AS isKept FROM articles a
      LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id WHERE a.feed_id = ?`,
    [userId, feedId],
  )
  const others = articles.filter((email) => !email.isKept && !stays(email)).map(({ id }) => id)
  await runAll(db, [
    ...chunk(others).flatMap(removals),
    ...['notices', 'ai_texts'].map((table) => without(table, userId, feedId)),
    forgetDraft(userId),
  ])
  return { isEmpty: others.length === articles.length }
}

/** Removes what belongs to emails that are gone. */
const without = (table: string, userId: string, feedId: string) => ({
  sql: `DELETE FROM ${table} WHERE user_id = ? AND article_id LIKE ?
    AND NOT EXISTS (SELECT 1 FROM articles a WHERE a.id = article_id)`,
  params: [userId, `${feedId}-%`],
})

const pictures = command({
  summary: 'Get the pictures that came inside of an email, by their numbers in its text',
  effect: 'read',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run({ db, userId }, { id }): Promise<Record<string, string>> {
    const rows = await db.all<{ number: number; src: string }>(
      `SELECT p.number, p.src FROM articles a JOIN mail_pictures p ON p.article_id = a.id WHERE a.id = ? AND ${isReachable}`,
      [id, userId, userId],
    )
    return Object.fromEntries(rows.map(({ number, src }) => [`cid:${number}`, src]))
  },
})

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
    for (const { id: feed } of await feedsOf(context, id))
      await changeFeed(context, feed, async () => {
        const { isEmpty } = await forget(context, feed)
        await db.batch([
          without('marks', userId, feed),
          {
            sql: 'UPDATE notices SET body = outside, mails = NULL, outside = NULL WHERE user_id = ? AND mails LIKE ?',
            params: [userId, `%"${feed}"%`],
          },
          isEmpty
            ? { sql: 'DELETE FROM feeds WHERE id = ?', params: [feed] }
            : {
                sql: `UPDATE subscriptions SET deleted = 1, ${asideChanges.false}, updated_at = ? WHERE user_id = ? AND feed_id = ?`,
                params: [now(), now(), userId, feed],
              },
          { sql: 'UPDATE feeds SET mail = NULL WHERE id = ?', params: [feed] },
        ])
        return false
      })
    changed('feeds', 'articles', 'lists', 'notices', 'connections')
  },
})

export const mailCommands = {
  'mail.list': list,
  'mail.connect': connect,
  'mail.folders': folders,
  'mail.look': look,
  'mail.follow': follow,
  'mail.pictures': pictures,
  'mail.disconnect': disconnect,
}
