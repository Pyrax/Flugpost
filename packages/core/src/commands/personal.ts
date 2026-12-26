import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import { joinReadCounts, unreadCount } from '../counts.ts'
import { first } from '../db.ts'
import { retry } from '../deliver.ts'
import { bringIn } from '../exchange.ts'
import { newId } from '../id.ts'
import { mayAnnounce, saysOutside } from '../mail/privacy.ts'
import { applyMutes, tryRule } from '../muting.ts'
import { isNews, leaveOutSince, othersOf } from '../notices.ts'
import { isUsable, type RuleSpec, readSpec, ruleSpec } from '../rules.ts'
import {
  changeStatements,
  lookKey,
  lookKeyOf,
  readValue,
  saveValue,
  settingsHere,
  settingsPatch,
  withoutDefaults,
} from '../settings.ts'
import { checkSnapshot, schemaSite, takeSnapshot } from '../snapshot.ts'
import { inTurn } from '../turns.ts'
import { sinceOf, type Visit, visitGap, visitKey } from '../visit.ts'
import { forgetTrouble } from './ai.ts'
import { type ArticleRow, articleCommands } from './articles.ts'
import { assertTheme } from './extras.ts'

const day = 86_400_000
const home = command({
  summary: 'Overview: unread count, and what is new since the last visit',
  effect: 'read',
  input: z.object({ at: z.number().optional().describe('Answer for this time instead of now') }),
  async run({ db, userId, now }, { at = now() }) {
    // Found out by SQLite, because a phone answers one question sooner than two.
    const visit = `(SELECT iif(? - (value ->> 'last') > ${visitGap}, value ->> 'last', value ->> 'since') FROM settings
      WHERE user_id = ? AND key = '${visitKey}')`
    // A feed that was just added brings its past along, which is not news, and neither is anything two days older.
    const isNew = `(${isNews} OR a.published_at > v.since) AND a.published_at > v.since - ${2 * day}`
    const [unread, counts] = await Promise.all([
      first<{ count: number }>(
        db,
        `SELECT sum(${unreadCount}) AS count FROM subscriptions s JOIN feeds f ON f.id = s.feed_id ${joinReadCounts}
          WHERE s.user_id = ? AND s.deleted = 0`,
        [userId],
      ),
      first<{ before: number | null; fresh: number; arrived: number }>(
        db,
        `WITH v AS MATERIALIZED (SELECT before, ifnull(before, ?) AS since FROM (SELECT ${visit} AS before))
          SELECT v.before, n.* FROM v, (SELECT ifnull(sum(ifnull(m.read, 0) = 0), 0) AS fresh, count(*) AS arrived
          FROM v CROSS JOIN articles a CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
          CROSS JOIN feeds f ON f.id = a.feed_id LEFT JOIN marks m ON m.user_id = s.user_id AND m.article_id = a.id
          WHERE a.fetched_at > v.since AND ${isNew} AND ifnull(m.muted, 0) = 0) n`,
        [at - day, at, userId, userId],
      ),
    ])
    const before = counts?.before ?? undefined
    return {
      since: before,
      unread: unread?.count ?? 0,
      fresh: before ? (counts?.fresh ?? 0) : 0,
      /** New since the last visit, read or not. */
      arrived: before ? (counts?.arrived ?? 0) : 0,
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

const sections = command({
  summary:
    'The first unread articles of each folder that has a section of its own on the front page',
  effect: 'read',
  input: z.object({ limit: z.number().int().min(1).max(50).default(8) }),
  async run(
    context,
    { limit },
  ): Promise<{ id: string; feeds: string[]; articles: ArticleRow[] }[]> {
    const folders = await context.db.all<{ id: string; feeds: string }>(
      `SELECT id, (SELECT json_group_array(feed_id) FROM subscriptions s
          WHERE s.user_id = folders.user_id AND s.folder_id = folders.id AND s.deleted = 0) AS feeds
        FROM folders WHERE user_id = ? AND deleted = 0 AND json_extract(options, '$.home') = 1
        ORDER BY position, name COLLATE NOCASE`,
      [context.userId],
    )
    return Promise.all(
      folders.map(async ({ id, feeds }) => {
        const { articles } = await articleCommands['articles.list'].run(context, {
          view: 'unread',
          folderId: id,
          limit,
        })
        return { id, feeds: JSON.parse(feeds) as string[], articles }
      }),
    )
  },
})

const getSettings = command({
  summary: 'Read all settings',
  effect: 'read',
  input: z.object({}),
  run: settingsHere,
})

/** Anywhere else it would do nothing, and nobody could see why. */
function assertTellsNetwork({ host }: Context, { wifiOnly }: { wifiOnly?: boolean }) {
  if (wifiOnly && !host.isOnWifi)
    throw new UserError('Only the app on a phone can load news only on Wi-Fi.')
}

/** The key of a script or an AI elsewhere opens a server too, but it has no screen. */
async function assertHasScreen(context: Context, { ownLook }: { ownLook?: boolean }) {
  const session = lookKeyOf(context).slice(lookKey.length + 1)
  if (!ownLook || !session) return
  const isBrowser = "SELECT 1 AS yes FROM sessions WHERE id = ? AND kind = 'web'"
  if (!(await first(context.db, isBrowser, [session])))
    throw new UserError('Only the app or a browser that is signed in can have a look of its own.')
}

const updateSettings = command({
  summary: 'Change one or more settings. Leave out what should stay the same.',
  effect: 'write',
  input: settingsPatch,
  async check(context, input) {
    assertTellsNetwork(context, input)
    await assertHasScreen(context, input)
    if (input.theme) await assertTheme(context, input.theme)
  },
  async run(context, input) {
    assertTellsNetwork(context, input)
    await assertHasScreen(context, input)
    const { db, userId, now, changed } = context
    // A theme that is chosen right after the switch stays here too.
    await inTurn(context, 'settings', async () => {
      const statements = await changeStatements(context, input)
      // Whoever chooses the folder again after a problem waits for the files that are missing.
      if (input.markdown?.folder)
        statements.push(retry(userId, `folder:${input.markdown.folder}`, now()))
      if (statements.length > 0) await db.batch(statements)
    })
    if (input.ai || input.digests) await forgetTrouble(context)
    changed('settings', 'articles')
    if (input.order || input.mergeStories !== undefined) changed('lists')
    return settingsHere(context)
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
      'SELECT id, kind, name, spec, enabled FROM rules WHERE user_id = ? AND deleted = 0',
      [userId],
    )
    rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
    return rows.flatMap((row) => {
      const spec = readSpec(row.spec)
      return spec ? [{ ...row, spec, enabled: row.enabled === 1 }] : []
    })
  },
})

type RuleChange = Partial<Omit<Rule, 'spec'>> & { spec?: Partial<RuleSpec> }

/** The whole rule after a change. What the change leaves out stays as it is. */
async function changedRule(context: Context, { id, spec: change, ...rest }: RuleChange) {
  const old = id ? (await listRules.run(context, {})).find((rule) => rule.id === id) : undefined
  const { kind = old?.kind, name = old?.name, enabled = old?.enabled ?? true } = rest
  if (!kind || !name) throw new UserError('This alert or filter no longer exists.', 404)
  const sent = Object.entries(change ?? {}).filter(([, value]) => value !== undefined)
  const spec = ruleSpec.parse({ ...old?.spec, ...Object.fromEntries(sent) })
  const broken = spec.terms.find((term) => !isUsable(term))
  if (broken) throw new UserError(`This pattern does not work: ${broken}`)
  if (isEmpty(spec) && !spec.question) throw new UserError('Add at least one word, feed or folder.')
  return { kind, name, spec, enabled }
}

const saveRule = command({
  summary:
    'Create or change a rule for matching articles: mute hides them, save bookmarks them, alert notifies you about them. The spec holds words or phrases without quotation marks, such as {"terms": ["solar power"]}. For a change, send only what changes.',
  effect: 'write',
  input: z
    .object({
      id: z
        .string()
        .optional()
        .describe('Leave out to create a rule, which needs a kind and a name'),
      kind: ruleKind.optional(),
      name: z.string().trim().min(1, 'Enter a name.').max(80).optional(),
      spec: (withoutDefaults(ruleSpec) as z.ZodType<Partial<RuleSpec>>).optional(),
      enabled: z.boolean().optional(),
    })
    .refine(({ id, kind, name }) => id || (kind && name), 'A new rule needs a kind and a name.'),
  check: changedRule,
  async run(context, change) {
    const { db, userId, now, changed } = context
    const { kind, name, spec, enabled } = await changedRule(context, change)
    // Small models send an empty one for a new rule.
    const id = change.id || newId(now())
    await db.run(
      `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, name = excluded.name, spec = excluded.spec,
        enabled = excluded.enabled, updated_at = excluded.updated_at, deleted = 0`,
      [id, userId, kind, name, JSON.stringify(spec), Number(enabled), now()],
    )
    changed('rules')
    return { id, ...(kind === 'mute' ? await applyMutes(context) : { hidden: 0, back: 0 }) }
  },
})

const tryOutRule = command({
  summary: 'Tell which articles of the last week a rule would have found, without saving it',
  effect: 'read',
  input: z.object({
    spec: ruleSpec,
    kind: ruleKind.optional().describe('With mute, only what the rule would really hide'),
  }),
  run: (context, { spec, kind }) =>
    isEmpty(spec) ? Promise.resolve({ count: 0, titles: [] }) : tryRule(context, spec, kind),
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
  /** With those that are new: see `othersOf`. */
  others?: string | null
}

const listNotices = command({
  summary: 'List recent notifications and alerts, including alerts held back by their daily limit',
  effect: 'read',
  input: z.object({
    status: z.enum(['new', 'any']).default('any'),
    limit: z.number().int().min(1).max(100).default(30),
  }),
  run(context, { status, limit }) {
    const { db, userId, isForOthers, now } = context
    const isNew = status === 'new'
    // A later time than now is from a clock that was ahead. Such an alert was told long ago.
    const isHeld = "(kind = 'alert' AND created_at BETWEEN ? AND ?)"
    return db.all<Notice>(
      `SELECT id, kind, title, ${isForOthers ? `${saysOutside('n', 'n.user_id')} AS body` : 'body'}, article_id AS articleId, summary_id AS summaryId, status, created_at AS createdAt
        ${isNew ? `, ${othersOf('n')} AS others` : ''} FROM notices n
        WHERE ${isForOthers ? `${mayAnnounce('n', 'n.user_id')} AND ` : ''}user_id = ? AND status IN (${isNew ? "'new'" : "'new', 'seen', 'held', 'unsure'"}) ${isNew ? `AND NOT ${isHeld}` : ''} ORDER BY created_at DESC LIMIT ?`,
      [userId, ...(isNew ? [leaveOutSince(context), now()] : []), limit],
    )
  },
})

const seeNotices = command({
  summary: 'Mark notifications as seen',
  effect: 'write',
  input: z.object({
    before: z.number().int().optional(),
    articleId: z.string().optional().describe('Only what is about this article'),
  }),
  async run({ db, userId, now, changed }, { before, articleId }) {
    // A later time than now is from a clock that was ahead.
    const isMeant = `user_id = ? AND status = 'new' AND (created_at <= ? OR created_at > ?)
      ${articleId ? 'AND article_id = ?' : ''}`
    const values = [userId, before ?? now(), now(), ...(articleId ? [articleId] : [])]
    if (!(await first(db, `SELECT 1 AS yes FROM notices WHERE ${isMeant}`, values))) return
    await db.run(`UPDATE notices SET status = 'seen' WHERE ${isMeant}`, values)
    changed('notices')
  },
})

const exportData = command({
  summary:
    'Export everything personal as one file: feeds, folders, rules, settings, bookmarks, notes and read articles',
  effect: 'read',
  access: 'person',
  input: z.object({}),
  run: async ({ db, userId, now }) => ({
    // First, where someone who opens the file sees it.
    $schema: `${schemaSite}export.schema.json`,
    ...(await takeSnapshot(db, userId, now(), { days: 3650 })),
  }),
})

const countKept = async ({ db, userId }: Context) =>
  (await first<{ feeds: number; bookmarks: number; rules: number }>(
    db,
    `SELECT (SELECT count(*) FROM subscriptions WHERE user_id = ? AND deleted = 0) AS feeds,
      (SELECT count(*) FROM marks WHERE user_id = ? AND bookmarked_at IS NOT NULL) AS bookmarks,
      (SELECT count(*) FROM rules WHERE user_id = ? AND deleted = 0) AS rules`,
    [userId, userId, userId],
  )) ?? { feeds: 0, bookmarks: 0, rules: 0 }

const importData = command({
  summary:
    'Import a file made by the export. Newer entries win, nothing is deleted, and what was removed since then comes back. Returns how many feeds, bookmarks and rules came along.',
  effect: 'danger',
  access: 'person',
  input: z.object({ data: z.unknown() }),
  async run(context, { data }) {
    const snapshot = checkSnapshot(
      data,
      'Flugpost cannot read this file. It takes one that “Export everything” has saved. For a list of feeds, choose “Import feeds”.',
    )
    const before = await countKept(context)
    await bringIn(context, snapshot, true)
    context.changed('lists')
    const after = await countKept(context)
    return {
      feeds: after.feeds - before.feeds,
      bookmarks: after.bookmarks - before.bookmarks,
      rules: after.rules - before.rules,
    }
  },
})

export const personalCommands = {
  'home.get': home,
  'home.visit': visit,
  'articles.sections': sections,
  'settings.get': getSettings,
  'settings.update': updateSettings,
  'rules.list': listRules,
  'rules.save': saveRule,
  'rules.remove': removeRule,
  'rules.try': tryOutRule,
  'notices.list': listNotices,
  'notices.see': seeNotices,
  'data.export': exportData,
  'data.import': importData,
}
