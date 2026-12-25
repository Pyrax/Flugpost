import type { Context } from './context.ts'
import { runAll } from './db.ts'
import { findSince } from './muting.ts'
import { heldSince, isNews } from './notices.ts'
import { quietSince } from './quiet.ts'
import { readSpec } from './rules.ts'
import { alerts, alertsLeft, askable, type Hit } from './rulings.ts'
import { readSettings } from './settings.ts'
import { storeInTurn } from './turns.ts'

export interface Form {
  id: string
  name: string
  spec: string
  /** Whether it is an alert that is neither paused nor deleted. */
  isOn: number
}

/** The rules as they are now. Without their time, which also changes when two folders become one. */
export const readForms = ({ db, userId }: Context): Promise<Form[]> =>
  db.all<Form>(
    `SELECT id, name, spec, kind = 'alert' AND enabled = 1 AND deleted = 0 AS isOn FROM rules WHERE user_id = ?`,
    [userId],
  )

/** The rules that have changed, each with what it was looking for before. */
type Changes = Map<string, string | undefined>

/** When a feed `isMoved` or gone, every alert may be about something else. */
export async function changesSince(
  context: Context,
  before: Form[],
  isMoved: boolean,
): Promise<Changes> {
  const known = new Map(before.map((form) => [form.id, form]))
  const others = (await readForms(context)).filter(
    (form) => isMoved || JSON.stringify(known.get(form.id)) !== JSON.stringify(form),
  )
  return new Map(others.map(({ id }) => [id, known.get(id)?.spec]))
}

/**
 * After a flight, the news are often here before sync brings an alert as someone has changed it on another device
 * meanwhile. Nobody was told about them yet, because the app waits for sync, see `holdAlerts`, and at night for the
 * morning. So the alert counts for them in its new form: what no longer fits is taken back, and what fits now is told.
 * What has rung already stays.
 */
export const followAlerts = (
  context: Context,
  changes: Changes,
  since = heldSince(context),
): Promise<void> =>
  storeInTurn(context.db, async () => {
    const { db, userId, now } = context
    const { notifications, timeZone } = await readSettings(db, userId)
    const evening = quietSince(notifications, timeZone, now()) ?? since
    const untold = { since, evening: Math.min(since, evening) }
    // Filters come with them, and nobody is told about what is hidden.
    await db.run(
      `UPDATE notices SET status = 'rejected' WHERE user_id = ? AND kind = 'alert' AND status IN ('new', 'held')
        AND created_at >= ? AND EXISTS (SELECT 1 FROM marks m WHERE m.user_id = notices.user_id
        AND m.article_id = notices.article_id AND m.muted = 1)`,
      [userId, untold.evening],
    )
    for (const form of await readForms(context))
      if (changes.has(form.id)) await judgeAgain(context, form, changes.get(form.id), untold)
  })

interface Raised {
  id: string
  articleId: string
  status: 'new' | 'held' | 'asking'
  feedId: string
  outlet: string
  /** Whether an AI may read a feed of emails. */
  outside: number | null
}

async function judgeAgain(
  context: Context,
  rule: Form,
  before: string | undefined,
  { since, evening }: { since: number; evening: number },
): Promise<void> {
  const { db, userId, now } = context
  const time = now()
  // Nobody was told about what waits for an AI either, however long ago it came.
  const raised = await db.all<Raised>(
    `SELECT n.id, n.article_id AS articleId, n.status, a.feed_id AS feedId, coalesce(s.title, f.title) AS outlet,
      s.options ->> 'outside' AS outside FROM notices n
      JOIN articles a ON a.id = n.article_id JOIN feeds f ON f.id = a.feed_id
      LEFT JOIN subscriptions s ON s.user_id = n.user_id AND s.feed_id = a.feed_id
      WHERE n.user_id = ? AND n.rule_id = ? AND n.kind = 'alert'
      AND (n.status = 'asking' OR (n.status = 'new' AND n.created_at >= ?) OR (n.status = 'held' AND n.created_at >= ?))
      ORDER BY n.created_at, n.id`,
    [userId, rule.id, evening, since],
  )
  const spec = rule.isOn ? readSpec(rule.spec) : undefined
  const answered = before && readSpec(before)?.question
  const ids = raised.map(({ articleId }) => articleId)
  const found = spec ? await findSince(context, spec, ids, since) : []
  const counted = raised.filter(({ status }) => status === 'new').length
  let left = spec ? (await alertsLeft(db, userId, rule.id, spec, time)) + counted : 0
  const statusOf = ({ articleId, status, feedId, outside }: Raised) => {
    // While an alert is paused, no AI is asked, and after that it goes on where it was.
    if (!spec && status === 'asking') return status
    const wanted = spec && found.includes(articleId) && askable({ id: feedId }, { outside }, spec)
    if (!wanted) return 'rejected'
    if (status === 'asking' || (wanted.question && wanted.question !== answered)) return 'asking'
    return left-- > 0 ? 'new' : 'held'
  }
  await runAll(
    db,
    // Someone may have seen it in the meantime.
    raised.map((one) => ({
      sql: 'UPDATE notices SET status = ?, body = ? WHERE id = ? AND status = ?',
      params: [statusOf(one), `${rule.name} · ${one.outlet}`, one.id, one.status],
    })),
  )
  if (!spec || found.length === 0) return
  const missing = await db.all<Hit & { feedId: string; outlet: string; outside: number | null }>(
    `SELECT a.id, a.title, a.story_id AS storyId, a.feed_id AS feedId, coalesce(s.title, f.title) AS outlet,
      s.options ->> 'outside' AS outside FROM articles a CROSS JOIN feeds f ON f.id = a.feed_id
      CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id WHERE ${isNews}
      AND a.id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM notices n WHERE n.user_id = s.user_id AND n.rule_id = ? AND n.article_id = a.id)
      ORDER BY a.published_at DESC, a.id`,
    [userId, JSON.stringify(found), rule.id],
  )
  // One after the other, so that an alert counts for the next article: one for each story, and so many a day.
  for (const { outlet, outside, feedId, ...hit } of missing) {
    const wanted = askable({ id: feedId }, { outside }, spec)
    const teller = { user_id: userId, id: rule.id, name: rule.name, outlet }
    if (wanted) await runAll(db, await alerts(db, teller, wanted, [hit], time))
  }
}
