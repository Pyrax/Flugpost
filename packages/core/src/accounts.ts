import { type Context, forUser, type Role, type System, UserError } from './context.ts'
import { chunk, first, marks, type Statement } from './db.ts'
import { newId } from './id.ts'
import { isMail } from './mail/privacy.ts'
import { applyMutes } from './muting.ts'
import { markOldRead } from './readers.ts'
import { addedTime } from './snapshot.ts'

/** Accounts exist only on servers. A single device has one person named "local" and no password. */
const day = 86_400_000
const encoder = new TextEncoder()

/** "pair" is what a phone scans. The phone gets a key of its own for it, once. */
type SessionKind = 'web' | 'device' | 'invite' | 'pair'

const toBase64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))

/** Workers allow at most 100,000 rounds. The number is stored with the hash, so it can grow later. */
const rounds = 100_000

async function derive(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-512', salt, iterations }, key, 256),
  )
}

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  return `${rounds}.${toBase64(salt)}.${toBase64(await derive(password, salt, rounds))}`
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [iterations = '', salt = '', hash = ''] = stored.split('.')
  const actual = await derive(password, fromBase64(salt), Number(iterations))
  const expected = fromBase64(hash)
  let difference = actual.length ^ expected.length
  for (const [index, byte] of actual.entries()) difference |= byte ^ (expected[index] ?? 0)
  return difference === 0
}

/** Only the hash of a token is stored, so a stolen database opens no account. */
export const hashToken = async (token: string) =>
  toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))))

export const pairPrefix = 'once-'

const lifetimes = {
  web: 90 * day,
  device: null,
  invite: 7 * day,
  pair: 10 * 60_000,
} satisfies Record<SessionKind, number | null>

export async function createSession(
  system: System,
  userId: string,
  kind: SessionKind,
  name: string,
): Promise<string> {
  const random = toBase64(crypto.getRandomValues(new Uint8Array(32)))
  // Apps see from its beginning that they have to change it for a key.
  const token = kind === 'pair' ? `${pairPrefix}${random}` : random
  const time = system.now()
  const life = lifetimes[kind]
  await system.db.run(
    'INSERT INTO sessions (id, user_id, kind, name, used_at, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      await hashToken(token),
      userId,
      kind,
      name.slice(0, 80),
      // A key was not used by anyone when it is made.
      kind === 'device' ? 0 : time,
      time,
      life && time + life,
    ],
  )
  return token
}

export interface Session {
  id: string
  userId: string
  name: string
  role: Role
  kind: SessionKind
  /** It lasts longer from now on, and so must the cookie. */
  isLonger?: boolean
}

export async function readSession(system: System, token: string): Promise<Session | undefined> {
  const id = await hashToken(token)
  const row = await first<Session & { usedAt: number }>(
    system.db,
    `SELECT s.id, s.user_id AS userId, u.name, u.role, s.kind, s.used_at AS usedAt FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND (s.expires_at IS NULL OR s.expires_at > ?)`,
    [id, system.now()],
  )
  if (!row) return undefined
  const { usedAt, ...session } = row
  const time = system.now()
  // Browsers stay signed in as long as they are used. An invitation ends on its day.
  const isLonger =
    time - usedAt > day / 24 &&
    (await system.db
      .run(
        "UPDATE sessions SET used_at = ?, expires_at = iif(kind = 'web', ?, expires_at) WHERE id = ?",
        [time, time + lifetimes.web, id],
      )
      .then(
        () => true,
        (error) => {
          // When nothing more can be stored, people can still read.
          console.error('Flugpost: a session was not extended.', error)
          return false
        },
      ))
  return { ...session, isLonger }
}

export const endSession = async (system: System, token: string) =>
  system.db.run('DELETE FROM sessions WHERE id = ?', [await hashToken(token)])

/** Gives a new key for the code that a phone scanned. The code works only once. */
export async function pairDevice(system: System, code: string, name: string): Promise<string> {
  const session = await readSession(system, code)
  const isMine =
    session?.kind === 'pair' &&
    // Of two phones at the same moment, one gets the row.
    (await system.db.all('DELETE FROM sessions WHERE id = ? RETURNING id', [session.id])).length > 0
  if (!isMine) throw new UserError('This code was used already or is too old. Make a new one.', 403)
  return createSession(system, session.userId, 'device', name || 'Phone')
}

export const hasUsers = async (system: System) =>
  Boolean(await first(system.db, 'SELECT 1 AS yes FROM users LIMIT 1'))

const checkRules = (password: string) => {
  if (password.length < 10) throw new UserError('Use at least 10 characters for the password.')
  if (password.length > 200) throw new UserError('This password is too long.')
}

/** For whoever comes second to a new server. */
export const isOccupied = () => new UserError('This server already has an account.', 403)

/** `isFirst` is for the account that a new server begins with. */
export async function createUser(
  system: System,
  user: { name: string; password?: string; role: Role; isFirst?: boolean },
): Promise<string> {
  const name = user.name.trim()
  if (!name || name.length > 60) throw new UserError('Enter a name.')
  if (user.password !== undefined) checkRules(user.password)
  if (await findUser(system, name)) throw new UserError('This name is taken.')
  const id = newId(system.now())
  const password = user.password === undefined ? null : await hashPassword(user.password)
  // Of two people at the same moment, one gets the row.
  const added = await system.db.all(
    `INSERT OR IGNORE INTO users (id, name, password, role, created_at) SELECT ?, ?, ?, ?, ?
      ${user.isFirst ? 'WHERE NOT EXISTS (SELECT 1 FROM users)' : ''} RETURNING id`,
    [id, name, password, user.role, system.now()],
  )
  if (added.length === 0) throw user.isFirst ? isOccupied() : new UserError('This name is taken.')
  return id
}

/** SQLite only knows from A to Z that a capital and a small letter are the same. A server has few people to go through. */
export async function findUser({ db }: System, name: string) {
  const users = await db.all<{ id: string; name: string; password: string | null }>(
    'SELECT id, name, password FROM users',
  )
  const plain = (text: string) => text.trim().normalize('NFC').toLowerCase()
  return (
    users.find((user) => user.name === name.trim()) ??
    users.find((user) => plain(user.name) === plain(name))
  )
}

/** Checked even when the name is unknown, so the time it takes does not tell which names exist. */
const nobody = `${rounds}.${toBase64(new Uint8Array(16))}.${toBase64(new Uint8Array(32))}`

export async function login(
  system: System,
  name: string,
  password: string,
): Promise<string | undefined> {
  const user = await findUser(system, name)
  const isRight = await checkPassword(password.slice(0, 200), user?.password ?? nobody)
  return user?.password && isRight ? user.id : undefined
}

export async function hasPassword({ db }: System, userId: string): Promise<boolean> {
  return Boolean(
    await first(db, 'SELECT 1 FROM users WHERE id = ? AND password IS NOT NULL', [userId]),
  )
}

export async function setPassword(
  system: System,
  userId: string,
  password: string,
  { keep, devices = false }: { keep?: string; devices?: boolean } = {},
): Promise<void> {
  checkRules(password)
  await system.db.batch([
    {
      sql: 'UPDATE users SET password = ? WHERE id = ?',
      params: [await hashPassword(password), userId],
    },
    // A new password signs out every other browser. Devices have their own keys, which stay unless someone took one.
    {
      sql: `DELETE FROM sessions WHERE user_id = ? ${devices ? '' : "AND kind <> 'device'"} AND id <> ?`,
      params: [userId, keep ?? ''],
    },
  ])
}

/** Takes back feeds that are no longer assigned, and gives every member of a group its feeds. */
export async function applyGroups(context: Context): Promise<void> {
  const { db, now } = context
  const time = now()
  // First, because another group may assign the same feed and bring it back.
  const lost = await db.all<{ userId: string }>(
    `UPDATE subscriptions SET deleted = 1, group_id = NULL, updated_at = ? WHERE group_id IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM group_members gm JOIN group_feeds gf ON gf.group_id = gm.group_id
        WHERE gm.group_id = subscriptions.group_id AND gm.user_id = subscriptions.user_id AND gf.feed_id = subscriptions.feed_id) RETURNING user_id AS userId`,
    [time],
  )
  const missing = await db.all<{
    userId: string
    feedId: string
    groupId: string
    groupName: string
  }>(
    // SQLite takes the name from the row with the smallest id.
    `SELECT gm.user_id AS userId, gf.feed_id AS feedId, min(g.id) AS groupId, g.name AS groupName FROM groups g
      JOIN group_members gm ON gm.group_id = g.id JOIN group_feeds gf ON gf.group_id = g.id
      WHERE NOT EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = gm.user_id AND s.feed_id = gf.feed_id AND s.deleted = 0)
      GROUP BY gm.user_id, gf.feed_id`,
  )
  const folders = new Map<string, string>()
  for (const { userId, groupId, groupName } of missing) {
    const key = `${userId} ${groupId}`
    if (folders.has(key)) continue
    const known = await first<{ id: string }>(
      db,
      `SELECT id FROM folders WHERE user_id = ? AND deleted = 0 AND (group_id = ? OR (group_id IS NULL AND name = ?))
        ORDER BY group_id IS NULL LIMIT 1`,
      [userId, groupId, groupName],
    )
    const id = known?.id ?? newId(now())
    folders.set(key, id)
    if (known) continue
    await db.run(
      `INSERT INTO folders (id, user_id, name, position, group_id, updated_at)
        VALUES (?, ?, ?, (SELECT ifnull(max(position), 0) + 1 FROM folders WHERE user_id = ?), ?, ?)`,
      [id, userId, groupName, userId, groupId, now()],
    )
  }
  // Who only comes from one group to another has never lost the feed, and what they have not read stays unread.
  const stays = 'subscriptions.updated_at = excluded.updated_at'
  for (const part of chunk(missing)) {
    await db.batch(
      part.map(({ userId, feedId, groupId }) => ({
        sql: `INSERT INTO subscriptions (user_id, feed_id, folder_id, group_id, folder_changed_at, added_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (user_id, feed_id) DO UPDATE SET folder_id = excluded.folder_id, folder_changed_at = excluded.updated_at,
          group_id = excluded.group_id, deleted = 0, updated_at = excluded.updated_at,
          removed_at = iif(${stays}, removed_at, min(subscriptions.updated_at, excluded.added_at - 1)),
          added_at = iif(${stays}, subscriptions.added_at, excluded.added_at)`,
        params: [
          userId,
          feedId,
          folders.get(`${userId} ${groupId}`) ?? null,
          groupId,
          addedTime(time),
          time,
          time,
        ],
      })),
    )
    for (const { userId, feedId } of part) await markOldRead(context, feedId, userId)
  }
  for (const userId of new Set(missing.map(({ userId }) => userId)))
    await applyMutes(forUser(context, userId))
  // A folder that a group brought goes when nothing is left in it.
  await db.run(
    `UPDATE folders SET deleted = 1, updated_at = ? WHERE group_id IS NOT NULL AND deleted = 0 AND NOT EXISTS
      (SELECT 1 FROM subscriptions s WHERE s.user_id = folders.user_id AND s.folder_id = folders.id AND s.deleted = 0)`,
    [now()],
  )
  context.emit({ type: 'changed', topics: ['feeds', 'articles', 'accounts'] })
  // Only for them, because the open lists of everyone else stay as they are.
  for (const userId of new Set(lost.map(({ userId }) => userId)))
    context.emit({ type: 'changed', topics: ['lists'], userId })
}

/** Everything that belongs to one person, besides the words in chats and the account itself. */
const personal = [
  'chats',
  'folders',
  'subscriptions',
  'marks',
  'settings',
  'rules',
  'notices',
  'deliveries',
  'ai_texts',
  'versions',
  'ai_usage',
  'summaries',
  'group_members',
  'sessions',
  'shared_texts',
]

const copiesOf = "SELECT id FROM feeds WHERE url LIKE '%#only-' || ?"

export async function removeUser(context: Context, id: string): Promise<void> {
  await context.db.batch([
    {
      sql: 'DELETE FROM chat_messages WHERE chat_id IN (SELECT id FROM chats WHERE user_id = ?)',
      params: [id],
    },
    ...personal.map((table) => ({
      sql: `DELETE FROM ${table} WHERE user_id = ?`,
      params: [id],
    })),
    // The copies of what this person kept, see copies.ts. Nobody else may get to read them.
    {
      sql: `DELETE FROM articles_fts WHERE rowid IN (SELECT n FROM articles WHERE feed_id IN (${copiesOf}))`,
      params: [id],
    },
    { sql: `DELETE FROM articles WHERE feed_id IN (${copiesOf})`, params: [id] },
    { sql: 'DELETE FROM users WHERE id = ?', params: [id] },
  ])
}

/** A phone may sync, or an AI may write, while its person is removed. What they store after that belongs to nobody. */
export const forgetRemoved: Statement[] = personal.map((table) => ({
  // What belongs to the server or to everyone has a short name in place of a person, such as "server" or "*".
  sql: `DELETE FROM ${table} WHERE length(user_id) > 10 AND user_id NOT IN (SELECT id FROM users)`,
}))

export async function saveGroup(
  context: Context,
  group: { id?: string; name: string; members: string[]; feeds: string[] },
): Promise<string> {
  const id = group.id ?? newId(context.now())
  await context.db.batch([
    {
      // Whoever gave the folder a name of their own keeps it.
      sql: `UPDATE folders SET name = ?, name_changed_at = ?, updated_at = ? WHERE group_id = ?
        AND name = (SELECT name FROM groups WHERE id = ?)`,
      params: [group.name, context.now(), context.now(), id, id],
    },
    {
      sql: 'INSERT INTO groups (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name',
      params: [id, group.name, context.now()],
    },
    { sql: 'DELETE FROM group_members WHERE group_id = ?', params: [id] },
    { sql: 'DELETE FROM group_feeds WHERE group_id = ?', params: [id] },
  ])
  for (const part of chunk(group.members)) {
    await context.db.run(
      `INSERT INTO group_members (group_id, user_id) SELECT ?, id FROM users WHERE id IN (${marks(part.length)})`,
      [id, ...part],
    )
  }
  // Emails belong to one person, also when that is the administrator, and so do bookmarks from another device.
  for (const part of chunk(group.feeds.filter((feed) => !isMail(feed)))) {
    await context.db.run(
      `INSERT INTO group_feeds (group_id, feed_id) SELECT ?, id FROM feeds WHERE id IN (${marks(part.length)})
        AND url NOT LIKE '%#only-%'`,
      [id, ...part],
    )
  }
  await applyGroups(context)
  return id
}
