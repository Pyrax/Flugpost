import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { newId } from '../id.ts'
import { applyMutes, tryRule } from '../muting.ts'
import { bringIn } from '../places.ts'
import { isUsable, type RuleSpec, readSpec, ruleSpec } from '../rules.ts'
import {
  readSettings,
  readValue,
  saveValue,
  settingRows,
  settingsPatch,
  writeValue,
} from '../settings.ts'
import { checkSnapshot, takeSnapshot } from '../snapshot.ts'
import { sinceOf, type Visit, visitGap, visitKey } from '../visit.ts'

const day = 86_400_000
const home = command({
  summary:
    'Overview: unread count, what is new since the last visit and the stories most outlets report on',
  effect: 'read',
  input: z.object({ at: z.number().optional().describe('Answer for this time instead of now') }),
  async run({ db, userId, now }, { at = now() }) {
    // Found out by SQLite, because a phone answers one question sooner than two.
    const visit = `(SELECT iif(? - (value ->> 'last') > ${visitGap}, value ->> 'last', value ->> 'since') FROM settings
      WHERE user_id = ? AND key = '${visitKey}')`
    const mine = `FROM articles a JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
      LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id WHERE ifnull(m.muted, 0) = 0`
    // A feed that was just added brings its past along, which is not news.
    const isNew =
      '(a.fetched_at > v.since AND (a.fetched_at > s.added_at + 60000 OR a.published_at > v.since))'
    const [unread, counts, stories, readToday] = await Promise.all([
      first<{ count: number }>(
        db,
        `SELECT count(*) AS count FROM subscriptions s JOIN articles a ON a.feed_id = s.feed_id WHERE s.user_id = ? AND s.deleted = 0
          AND a.id NOT IN (SELECT article_id FROM marks WHERE user_id = ? AND (read = 1 OR muted = 1))`,
        [userId, userId],
      ),
      first<{
        before: number | null
        fresh: number
        arrived: number
        today: number
        feeds: number
      }>(
        db,
        `WITH v AS MATERIALIZED (SELECT before, ifnull(before, ?) AS since FROM (SELECT ${visit} AS before))
          SELECT v.before, n.* FROM v, (SELECT ifnull(sum(${isNew} AND ifnull(m.read, 0) = 0), 0) AS fresh, ifnull(sum(${isNew}), 0) AS arrived,
          ifnull(sum(a.published_at > ?), 0) AS today, count(DISTINCT CASE WHEN a.published_at > ? THEN a.feed_id END) AS feeds
          FROM v CROSS JOIN subscriptions s CROSS JOIN articles a ON a.feed_id = s.feed_id
          LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
          WHERE s.user_id = ? AND s.deleted = 0 AND ifnull(m.muted, 0) = 0 AND (a.fetched_at > v.since OR a.published_at > ?)) n`,
        [at - day, at, userId, at - day, at - day, userId, at - day],
      ),
      db.all<{ storyId: string; id: string; title: string; outlets: number; publishedAt: number }>(
        `SELECT a.story_id AS storyId, a.id, a.title, count(DISTINCT a.feed_id) AS outlets, max(a.published_at) AS publishedAt
          ${mine} AND a.published_at > ? GROUP BY a.story_id HAVING outlets > 1 ORDER BY outlets DESC, publishedAt DESC LIMIT 5`,
        [userId, at - 1.5 * day],
      ),
      first<{ count: number }>(
        db,
        // Nothing changes before it is opened, and changes have an index.
        'SELECT count(*) AS count FROM marks WHERE user_id = ? AND opened_at > ? AND updated_at > ?',
        [userId, at - day, at - day],
      ),
    ])
    const before = counts?.before ?? undefined
    return {
      since: before,
      unread: unread?.count ?? 0,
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
  async run(context) {
    const time = context.now()
    const current = await readValue<Visit>(context.db, context.userId, visitKey)
    const next: Visit = { since: current && sinceOf(current, time), last: time }
    await saveValue(context, visitKey, next)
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
    const statements = settingRows(input).map(([key, value]) =>
      writeValue(userId, key, value, time),
    )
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

const isEmpty = ({ terms, feeds, folders }: RuleSpec) =>
  terms.length + feeds.length + folders.length === 0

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
    'Create or change a rule for matching articles: mute hides them, save bookmarks them, alert notifies you about them. The spec holds words or phrases without quotation marks, such as {"terms": ["solar power"]}.',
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
    if (isEmpty(spec) && !spec.question)
      throw new UserError('Add at least one word, feed or folder.')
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
    isEmpty(spec) ? Promise.resolve({ count: 0, titles: [] }) : tryRule(context, spec),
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
  input: z.object({
    before: z.number().int().optional(),
    articleId: z.string().optional().describe('Only what is about this article'),
  }),
  async run({ db, userId, now, changed }, { before, articleId }) {
    await db.run(
      `UPDATE notices SET status = 'seen' WHERE user_id = ? AND status = 'new' AND created_at <= ?
        ${articleId ? 'AND article_id = ?' : ''}`,
      [userId, before ?? now(), ...(articleId ? [articleId] : [])],
    )
    changed('notices')
  },
})

interface FeedStats {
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
          WHERE user_id = ? AND opened_at > ? AND updated_at > ? GROUP BY 1 ORDER BY 1`,
        [now(), userId, since, since],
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
    const snapshot = checkSnapshot(data, 'This is not a Flugpost export.')
    const before = await countKept(context)
    await bringIn(context, snapshot, true)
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
