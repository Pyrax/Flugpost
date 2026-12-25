import { z } from 'zod'
import {
  applyGroups,
  checkPassword,
  createSession,
  createUser,
  hashToken,
  removeUser,
  saveGroup,
  setPassword,
} from '../accounts.ts'
import { monthOf } from '../ai/usage.ts'
import { command, UserError } from '../context.ts'
import { type Db, first } from '../db.ts'
import { forgetUnknownBrowsers, readBrowsers, saveBrowsers } from '../notices.ts'

const name = z.string().trim().min(1, 'Enter a name.').max(60)

const me = command({
  summary: 'Who is signed in',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  async run({ db, userId, role, host }) {
    const user = await first<{ name: string }>(db, 'SELECT name FROM users WHERE id = ?', [userId])
    return {
      name: user?.name ?? null,
      role,
      host: host.kind,
      /** Where this server is open to others, if its administrator said so. */
      address: host.url ?? null,
      can: {
        push: Boolean(host.sendPush),
        mail: Boolean(host.sendMail),
        folder: Boolean(host.files),
        programs: Boolean(host.runProgram),
      },
    }
  },
})

const changePassword = command({
  summary:
    'Change your password. Signs out all other browsers, and on request all apps and scripts.',
  effect: 'write',
  access: 'person',
  input: z.object({ current: z.string(), next: z.string(), devices: z.boolean().default(false) }),
  async run(context, { current, next, devices }) {
    const user = await first<{ password: string | null }>(
      context.db,
      'SELECT password FROM users WHERE id = ?',
      [context.userId],
    )
    if (!user?.password || !(await checkPassword(current, user.password)))
      throw new UserError('The current password is wrong.')
    await setPassword(context, context.userId, next, { keep: context.sessionId, devices })
    await forgetUnknownBrowsers(context)
  },
})

const devices = command({
  summary: 'List the devices, apps and browsers that are signed in',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  async run({ db, userId, now, sessionId: here }) {
    const rows = await db.all<{
      id: string
      kind: 'web' | 'device'
      name: string
      usedAt: number
      createdAt: number
    }>(
      `SELECT id, kind, name, used_at AS usedAt, created_at AS createdAt FROM sessions WHERE user_id = ? AND kind IN ('web', 'device')
        AND (expires_at IS NULL OR expires_at > ?) ORDER BY max(used_at, created_at) DESC`,
      [userId, now()],
    )
    return rows.map((row) => ({ ...row, isHere: row.id === here }))
  },
})

const addDevice = command({
  summary: 'Create a key for another device, a script or an MCP client. It is shown only once.',
  effect: 'write',
  access: 'person',
  input: z.object({ name }),
  async run(context, { name }) {
    if (context.host.kind !== 'server') throw new UserError('Only a server can do this.')
    const key = await createSession(context, context.userId, 'device', name)
    return { id: await hashToken(key), key }
  },
})

const pairPhone = command({
  summary: 'Create a code with which a phone connects itself. It works once and for 10 minutes.',
  effect: 'write',
  access: 'person',
  input: z.object({}),
  async run(context) {
    if (context.host.kind !== 'server') throw new UserError('Only a server can do this.')
    const code = await createSession(context, context.userId, 'pair', 'Phone')
    return { id: await hashToken(code), code, createdAt: context.now() }
  },
})

const removeDevice = command({
  summary: 'Sign out a device, app or browser',
  effect: 'danger',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    await context.db.run('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, context.userId])
    await forgetUnknownBrowsers(context)
  },
})

const listPeople = command({
  summary: 'List the people on this server',
  effect: 'read',
  access: 'owner',
  input: z.object({}),
  async run({ db, now }) {
    const rows = await db.all<{
      id: string
      name: string
      role: 'owner' | 'member'
      hasPassword: number
      createdAt: number
      usedAt: number | null
      feeds: number
      sharedTokens: number
    }>(
      `SELECT u.id, u.name, u.role, u.password IS NOT NULL AS hasPassword, u.created_at AS createdAt,
        (SELECT max(used_at) FROM sessions s WHERE s.user_id = u.id AND s.kind IN ('web', 'device')) AS usedAt,
        (SELECT count(*) FROM subscriptions s WHERE s.user_id = u.id AND s.deleted = 0) AS feeds,
        (SELECT ifnull(sum(input + output), 0) FROM ai_usage a WHERE a.user_id = u.id AND a.shared = 1 AND a.month = ?) AS sharedTokens
        FROM users u ORDER BY u.name COLLATE NOCASE`,
      [monthOf(now())],
    )
    return rows.map((row) => ({ ...row, hasPassword: row.hasPassword === 1 }))
  },
})

const invite = command({
  summary:
    'Add a person. Returns a code for a link with which they choose their password. It works for 7 days.',
  effect: 'write',
  access: 'owner',
  input: z.object({
    name,
    role: z.enum(['owner', 'member']).default('member'),
    groups: z.array(z.string()).max(100).default([]).describe('Ids of the groups to join'),
  }),
  async run(context, { groups, ...input }) {
    const id = await createUser(context, input)
    if (groups.length > 0) {
      await context.db.batch(
        groups.map((group) => ({
          sql: 'INSERT INTO group_members (group_id, user_id) SELECT id, ? FROM groups WHERE id = ?',
          params: [id, group],
        })),
      )
      await applyGroups(context)
    }
    context.changed('accounts')
    return { id, code: await createSession(context, id, 'invite', 'Invitation') }
  },
})

const reinvite = command({
  summary: 'Create a new link for a person who lost their password or link',
  effect: 'write',
  access: 'owner',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    // Only the newest link works.
    await context.db.run("DELETE FROM sessions WHERE user_id = ? AND kind = 'invite'", [id])
    return { code: await createSession(context, id, 'invite', 'Invitation') }
  },
})

async function keepOneOwner(db: Db, id: string) {
  const row = await first<{ count: number }>(
    db,
    "SELECT count(*) AS count FROM users WHERE role = 'owner' AND password IS NOT NULL AND id <> ?",
    [id],
  )
  if (!row?.count)
    throw new UserError('The server needs at least one administrator who can sign in.')
}

const setRole = command({
  summary: 'Make a person an administrator, or a normal member again',
  effect: 'danger',
  access: 'owner',
  input: z.object({ id: z.string(), role: z.enum(['owner', 'member']) }),
  async run({ db, changed, emit }, { id, role }) {
    if (role === 'member') await keepOneOwner(db, id)
    await db.run('UPDATE users SET role = ? WHERE id = ?', [role, id])
    changed('accounts')
    emit({ type: 'changed', topics: ['accounts'], userId: id })
  },
})

const removePerson = command({
  summary: 'Remove a person and everything personal of theirs',
  effect: 'danger',
  access: 'owner',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    await keepOneOwner(context.db, id)
    await removeUser(context, id)
    context.changed('accounts')
  },
})

const listGroups = command({
  summary: 'List the groups with their members and assigned feeds',
  effect: 'read',
  access: 'owner',
  input: z.object({}),
  async run({ db }) {
    const [groups, members, feeds] = await Promise.all([
      db.all<{ id: string; name: string }>(
        'SELECT id, name FROM groups ORDER BY name COLLATE NOCASE',
      ),
      db.all<{ groupId: string; userId: string }>(
        'SELECT group_id AS groupId, user_id AS userId FROM group_members',
      ),
      db.all<{ groupId: string; feedId: string; title: string }>(
        'SELECT g.group_id AS groupId, f.id AS feedId, f.title FROM group_feeds g JOIN feeds f ON f.id = g.feed_id ORDER BY f.title COLLATE NOCASE',
      ),
    ])
    return groups.map((group) => ({
      ...group,
      members: members.filter(({ groupId }) => groupId === group.id).map(({ userId }) => userId),
      feeds: feeds
        .filter(({ groupId }) => groupId === group.id)
        .map(({ feedId, title }) => ({ id: feedId, title })),
    }))
  },
})

const saveGroupCommand = command({
  summary: 'Create or change a group. Its members get the assigned feeds at once.',
  effect: 'write',
  access: 'owner',
  input: z.object({
    id: z.string().optional(),
    name: z.string().trim().min(1, 'Enter a name.').max(80),
    members: z.array(z.string()).max(2000),
    feeds: z.array(z.string()).max(2000).describe('Feed ids'),
  }),
  run: async (context, group) => ({ id: await saveGroup(context, group) }),
})

const removeGroup = command({
  summary: 'Delete a group. Its members lose the feeds it assigned.',
  effect: 'danger',
  access: 'owner',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    await context.db.batch([
      { sql: 'DELETE FROM group_members WHERE group_id = ?', params: [id] },
      { sql: 'DELETE FROM group_feeds WHERE group_id = ?', params: [id] },
      { sql: 'DELETE FROM groups WHERE id = ?', params: [id] },
    ])
    await applyGroups(context)
  },
})

const subscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
})

const addPush = command({
  summary: 'Let this browser receive push notifications',
  effect: 'write',
  access: 'person',
  input: subscription,
  async run(context, { endpoint, keys }) {
    const session = context.sessionId
    const browsers = await readBrowsers(context)
    // A browser says at each start that it is there.
    if (browsers.some((known) => known.endpoint === endpoint && known.session === session)) return
    const others = browsers.filter((known) => known.endpoint !== endpoint)
    await saveBrowsers(context, [...others.slice(-9), { endpoint, keys, session }])
  },
})

const removePush = command({
  summary: 'Stop push notifications in this browser',
  effect: 'write',
  access: 'person',
  input: z.object({ endpoint: z.string() }),
  async run(context, { endpoint }) {
    const browsers = await readBrowsers(context)
    await saveBrowsers(
      context,
      browsers.filter((known) => known.endpoint !== endpoint),
    )
  },
})

export const accountCommands = {
  'accounts.me': me,
  'accounts.changePassword': changePassword,
  'accounts.devices': devices,
  'accounts.addDevice': addDevice,
  'accounts.pairPhone': pairPhone,
  'accounts.removeDevice': removeDevice,
  'accounts.list': listPeople,
  'accounts.invite': invite,
  'accounts.reinvite': reinvite,
  'accounts.setRole': setRole,
  'accounts.remove': removePerson,
  'groups.list': listGroups,
  'groups.save': saveGroupCommand,
  'groups.remove': removeGroup,
  'push.add': addPush,
  'push.remove': removePush,
}
