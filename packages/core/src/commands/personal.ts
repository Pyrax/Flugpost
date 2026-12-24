import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { first, type Statement } from '../db.ts'
import { newId } from '../id.ts'
import { applyMutes, tryRule } from '../muting.ts'
import { bringIn } from '../places.ts'
import { isUsable, type RuleSpec, readSpec, ruleSpec } from '../rules.ts'
import {
  isRecord,
  readSettings,
  readValue,
  type SettingKey,
  settingsPatch,
  settingsShape,
  writeValue,
} from '../settings.ts'
import { snapshotSchema, takeSnapshot } from '../sync.ts'
import { sinceOf, type Visit, visitKey } from '../visit.ts'

const day = 86_400_000
const home = command({
  summary:
    'Overview: unread count, what is new since the last visit and the stories most outlets report on',
  effect: 'read',
  input: z.object({}),
  async run({ db, userId, now }) {
    const visit = await readValue<Visit>(db, userId, visitKey)
    const before = visit && sinceOf(visit, now())
    const since = before ?? now() - day
    const mine = `FROM articles a JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id WHERE ifnull(m.muted, 0) = 0`
    // A feed that was just added brings its past along, which is not news.
    const isNew = '(a.fetched_at > ? AND (a.fetched_at > s.added_at + 60000 OR a.published_at > ?))'
    const [counts, stories, readToday] = await Promise.all([
      first<{ unread: number; fresh: number; arrived: number; today: number; feeds: number }>(
        db,
        `SELECT ifnull(sum(ifnull(m.read, 0) = 0), 0) AS unread, ifnull(sum(${isNew} AND ifnull(m.read, 0) = 0), 0) AS fresh,
          ifnull(sum(${isNew}), 0) AS arrived, ifnull(sum(a.published_at > ?), 0) AS today, count(DISTINCT CASE WHEN a.published_at > ? THEN a.feed_id END) AS feeds ${mine}`,
        [since, since, since, since, now() - day, now() - day, userId],
      ),
      db.all<{ storyId: string; id: string; title: string; outlets: number; publishedAt: number }>(
        `SELECT a.story_id AS storyId, a.id, a.title, count(DISTINCT a.feed_id) AS outlets, max(a.published_at) AS publishedAt
          ${mine} AND a.published_at > ? GROUP BY a.story_id HAVING outlets > 1 ORDER BY outlets DESC, publishedAt DESC LIMIT 5`,
        [userId, now() - 1.5 * day],
      ),
      first<{ count: number }>(
        db,
        'SELECT count(*) AS count FROM marks WHERE user_id = ? AND opened_at > ?',
        [userId, now() - day],
      ),
    ])
    return {
      since: before,
      unread: counts?.unread ?? 0,
      fresh: before ? (counts?.fresh ?? 0) : 0,
      /** New since the last visit, read or not. */
      arrived: before ? (counts?.arrived ?? 0) : 0,
      today: counts?.today ?? 0,
      feedsToday: counts?.feeds ?? 0,
      readToday: readToday?.count ?? 0,
      stories,
    }
  },
})

const visit = command({
  summary: 'Record that the app is being used. After a longer break, a new visit starts.',
  effect: 'write',
  input: z.object({}),
  async run({ db, userId, now }) {
    const time = now()
    const current = await readValue<Visit>(db, userId, visitKey)
    const next: Visit = { since: current && sinceOf(current, time), last: time }
    const { sql, params } = writeValue(userId, visitKey, next, time)
    await db.run(sql, params)
    return { since: next.since }
  },
})

const getSettings = command({
  summary: 'Read all settings',
  effect: 'read',
  input: z.object({}),
  run: ({ db, userId }) => readSettings(db, userId),
})

const updateSettings = command({
  summary: 'Change one or more settings. Leave out what should stay the same.',
  effect: 'write',
  input: settingsPatch,
  async run({ db, userId, now, changed }, input) {
    const time = now()
    const statements: Statement[] = []
    for (const key of Object.keys(input) as SettingKey[]) {
      const value = input[key]
      if (value === undefined) continue
      const shape = settingsShape[key]
      const before = await readValue(db, userId, key)
      const next = isRecord(value)
        ? {
            ...(isRecord(before) && shape.safeParse(before).success ? before : {}),
            ...Object.fromEntries(Object.entries(value).filter(([, one]) => one !== undefined)),
          }
        : value
      const parsed = shape.safeParse(next)
      if (!parsed.success)
        throw new UserError(parsed.error.issues[0]?.message ?? 'This value is not valid.')
      // Only what someone chose is kept. A default from here must not replace a choice from another device.
      const chosen = isRecord(next)
        ? Object.fromEntries(Object.entries(parsed.data as object).filter(([name]) => name in next))
        : parsed.data
      statements.push(writeValue(userId, key, chosen, time))
    }
    if (statements.length > 0) await db.batch(statements)
    changed('settings', 'articles')
    return readSettings(db, userId)
  },
})

const ruleKind = z.enum(['mute', 'alert', 'save'])
type RuleKind = z.infer<typeof ruleKind>

export interface Rule {
  id: string
  kind: RuleKind
  name: string
  spec: RuleSpec
  enabled: boolean
}

const listRules = command({
  summary: 'List the rules that mute, bookmark or alert',
  effect: 'read',
  input: z.object({}),
  async run({ db, userId }): Promise<Rule[]> {
    const rows = await db.all<Omit<Rule, 'spec' | 'enabled'> & { spec: string; enabled: number }>(
      'SELECT id, kind, name, spec, enabled FROM rules WHERE user_id = ? AND deleted = 0 ORDER BY kind, name COLLATE NOCASE',
      [userId],
    )
    return rows.flatMap((row) => {
      const spec = readSpec(row.spec)
      return spec ? [{ ...row, spec, enabled: row.enabled === 1 }] : []
    })
  },
})

const saveRule = command({
  summary:
    'Create or change a rule for matching articles: mute hides them, save bookmarks them, alert notifies you about them.',
  effect: 'write',
  input: z.object({
    id: z.string().optional().describe('Leave out to create a rule'),
    kind: ruleKind,
    name: z.string().trim().min(1, 'Enter a name.').max(80),
    spec: ruleSpec,
    enabled: z.boolean().default(true),
  }),
  async run(context, { id = newId(context.now()), kind, name, spec, enabled }) {
    const { db, userId, now, changed } = context
    const broken = spec.terms.find((term) => !isUsable(term))
    if (broken) throw new UserError(`This pattern does not work: ${broken}`)
    if (spec.terms.length + spec.feeds.length + spec.folders.length === 0 && !spec.question) {
      throw new UserError('Add at least one word, feed or folder.')
    }
    await db.run(
      `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, name = excluded.name, spec = excluded.spec,
        enabled = excluded.enabled, updated_at = excluded.updated_at`,
      [id, userId, kind, name, JSON.stringify(spec), Number(enabled), now()],
    )
    changed('rules')
    return { id, ...(kind === 'mute' ? await applyMutes(context) : { hidden: 0, back: 0 }) }
  },
})

const tryOutRule = command({
  summary: 'Tell which articles of the last week a rule would have found, without saving it',
  effect: 'read',
  input: z.object({ spec: ruleSpec }),
  run: (context, { spec }) =>
    spec.terms.length + spec.feeds.length + spec.folders.length === 0
      ? Promise.resolve({ count: 0, titles: [] })
      : tryRule(context, spec),
})

const removeRule = command({
  summary: 'Delete a rule',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const { db, userId, now, changed } = context
    await db.run('UPDATE rules SET deleted = 1, updated_at = ? WHERE user_id = ? AND id = ?', [
      now(),
      userId,
      id,
    ])
    changed('rules')
    return applyMutes(context)
  },
})

export interface Notice {
  id: string
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  articleId: string | null
  summaryId: string | null
  status: string
  createdAt: number
}

const listNotices = command({
  summary: 'List recent notifications and alerts, including alerts held back by their daily limit',
  effect: 'read',
  input: z.object({
    status: z.enum(['new', 'any']).default('any'),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  run: ({ db, userId }, { status, limit }) =>
    db.all<Notice>(
      `SELECT id, kind, title, body, article_id AS articleId, summary_id AS summaryId, status, created_at AS createdAt FROM notices
        WHERE user_id = ? AND status IN (${status === 'new' ? "'new'" : "'new', 'seen', 'held'"}) ORDER BY created_at DESC LIMIT ?`,
      [userId, limit],
    ),
})

const seeNotices = command({
  summary: 'Mark notifications as seen',
  effect: 'write',
  input: z.object({ before: z.number().int().optional() }),
  async run({ db, userId, now, changed }, { before }) {
    await db.run(
      "UPDATE notices SET status = 'seen' WHERE user_id = ? AND status = 'new' AND created_at <= ?",
      [userId, before ?? now()],
    )
    changed('notices')
  },
})

export interface FeedStats {
  feedId: string
  received: number
  opened: number
  bookmarked: number
  seconds: number
  advice?: 'drop' | 'favor'
}

const reading = command({
  summary: 'Your own reading statistics for each feed, with advice on feeds to drop or favor',
  effect: 'read',
  input: z.object({ days: z.number().int().min(1).max(365).default(30) }),
  async run({ db, userId, now }, { days }) {
    const since = now() - days * day
    const [rows, daily] = await Promise.all([
      db.all<FeedStats & { addedAt: number }>(
        `SELECT s.feed_id AS feedId, s.added_at AS addedAt, count(a.id) AS received, ifnull(sum(m.opened_at IS NOT NULL), 0) AS opened,
          ifnull(sum(m.bookmarked_at IS NOT NULL), 0) AS bookmarked, ifnull(sum(m.seconds), 0) AS seconds
          FROM subscriptions s LEFT JOIN articles a ON a.feed_id = s.feed_id AND a.published_at > ?
          LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
          WHERE s.user_id = ? AND s.deleted = 0 GROUP BY s.feed_id ORDER BY opened DESC, received DESC`,
        [since, userId],
      ),
      db.all<{ day: number; opened: number; seconds: number }>(
        `SELECT cast((? - opened_at) / 86400000 AS INTEGER) AS day, count(*) AS opened, sum(seconds) AS seconds FROM marks
          WHERE user_id = ? AND opened_at > ? GROUP BY 1 ORDER BY 1`,
        [now(), userId, since],
      ),
    ])
    const opened = rows.reduce((sum, row) => sum + row.opened, 0)
    const received = rows.reduce((sum, row) => sum + row.received, 0)
    const average = received > 0 ? opened / received : 0
    return {
      feeds: rows.map(({ addedAt, ...row }): FeedStats => {
        const rate = row.received > 0 ? row.opened / row.received : 0
        // Advice needs evidence: enough reading overall, enough articles and a feed that has been there for two weeks.
        const known = opened >= 10 && row.received >= 8 && now() - addedAt > 14 * day
        const advice = !known
          ? undefined
          : row.opened + row.bookmarked === 0
            ? 'drop'
            : rate > average * 2 && row.opened >= 5
              ? 'favor'
              : undefined
        return { ...row, advice }
      }),
      daily,
    }
  },
})

const exportData = command({
  summary:
    'Export everything personal as one file: feeds, folders, rules, settings, bookmarks, notes and read articles',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  run: ({ db, userId, now }) => takeSnapshot(db, userId, now(), 3650),
})

const countKept = async ({ db, userId }: Context) =>
  (await first<{ feeds: number; bookmarks: number }>(
    db,
    `SELECT (SELECT count(*) FROM subscriptions WHERE user_id = ? AND deleted = 0) AS feeds,
      (SELECT count(*) FROM marks WHERE user_id = ? AND bookmarked_at IS NOT NULL) AS bookmarks`,
    [userId, userId],
  )) ?? { feeds: 0, bookmarks: 0 }

const importData = command({
  summary:
    'Import a file made by the export. Newer entries win, nothing is deleted, and what was removed since then comes back. Returns how many feeds and bookmarks came along.',
  effect: 'danger',
  access: 'person',
  input: z.object({ data: z.unknown() }),
  async run(context, { data }) {
    const snapshot = snapshotSchema.safeParse(data)
    if (!snapshot.success) throw new UserError('This is not a Flugpost export.')
    const before = await countKept(context)
    await bringIn(context, snapshot.data, true)
    const after = await countKept(context)
    return { feeds: after.feeds - before.feeds, bookmarks: after.bookmarks - before.bookmarks }
  },
})

export const personalCommands = {
  'home.get': home,
  'home.visit': visit,
  'settings.get': getSettings,
  'settings.update': updateSettings,
  'rules.list': listRules,
  'rules.save': saveRule,
  'rules.remove': removeRule,
  'rules.try': tryOutRule,
  'notices.list': listNotices,
  'notices.see': seeNotices,
  'stats.reading': reading,
  'data.export': exportData,
  'data.import': importData,
}
