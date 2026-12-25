import type { Context } from './context.ts'
import { runAll } from './db.ts'
import { findSince } from './muting.ts'
import { heldSince, isNews, type NoticeStatus } from './notices.ts'
import { quietSince } from './quiet.ts'
import { readSpec } from './rules.ts'
import { alerts, alertsLeft, askable, type Hit } from './rulings.ts'
import { readSettings, readValue, type Settings, saveValue } from './settings.ts'
import { storeInTurn } from './turns.ts'

export interface Form {
  id: string
  name: string
  spec: string
  /** Whether it is an alert that is neither paused nor deleted. */
  isOn: number
  /** The same for a filter. */
  hides: number
}

/** The rules as they are now. Without their time, which also changes when two folders become one. */
export const readForms = ({ db, userId }: Context): Promise<Form[]> =>
  db.all<Form>(
    `SELECT id, name, spec, kind = 'alert' AND enabled = 1 AND deleted = 0 AS isOn,
      kind = 'mute' AND enabled = 1 AND deleted = 0 AS hides FROM rules WHERE user_id = ?`,
    [userId],
  )

/** The rules that have changed, each with what it was looking for before. */
type Changes = Map<string, string | undefined>

/** When a feed `isMoved`, gone or back, or a filter hides less, every alert may be about something else. */
export async function changesSince(
  context: Context,
  before: Form[],
  isMoved: boolean,
): Promise<Changes> {
  const known = new Map(before.map((form) => [form.id, form]))
  const forms = await readForms(context)
  const filters = new Set(forms.filter(({ hides }) => hides).map(({ id, spec }) => id + spec))
  const isAny = isMoved || before.some(({ id, spec, hides }) => hides && !filters.has(id + spec))
  const others = forms.filter(
    (form) => isAny || JSON.stringify(known.get(form.id)) !== JSON.stringify(form),
  )
  return new Map(others.map(({ id }) => [id, known.get(id)?.spec]))
}

/**
 * After a flight, the news are often here before sync brings an alert as someone has changed it on another device
 * meanwhile. Nobody was told about them yet, because the app waits for sync, see `holdAlerts`, and at night for the
 * morning. So the alert counts for them in its new form: what no longer fits is taken back, and what fits now is told.
 * What has rung already stays. `choices` are the settings from before this round.
 */
export const followAlerts = (
  context: Context,
  changes: Changes,
  choices: Settings,
  since = heldSince(context),
): Promise<void> =>
  storeInTurn(context.db, async () => {
    const { db, userId, now } = context
    const untold = { since, evening: Math.min(since, await eveningBefore(context, choices)) }
    // Filters come with them, and nobody is told about what is hidden. Another article may take its place.
    const hidden = await db.all<{ rule: string }>(
      `UPDATE notices SET status = 'withdrawn' WHERE user_id = ? AND kind = 'alert' AND status IN ('new', 'held')
        AND created_at BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM marks m WHERE m.user_id = notices.user_id
        AND m.article_id = notices.article_id AND m.muted = 1) RETURNING rule_id AS rule`,
      [userId, untold.evening, now()],
    )
    const others = new Set(hidden.map(({ rule }) => rule))
    for (const form of await readForms(context))
      if (changes.has(form.id)) await judgeAgain(context, form, changes.get(form.id), untold)
      else if (others.has(form.id)) await judgeAgain(context, form, form.spec, untold)
  })

const eveningKey = 'device:evening'

/** Since when alerts have been waiting for the morning, also when this is the first round after such a night. */
async function eveningBefore(
  { db, userId, now }: Context,
  { notifications, timeZone }: Settings,
): Promise<number> {
  const evenings = [
    await readValue<number | null>(db, userId, eveningKey),
    quietSince(notifications, timeZone, now()),
  ]
  return Math.min(...evenings.map((evening) => evening ?? Number.MAX_SAFE_INTEGER))
}

/**
 * Notes at the end of a round whether alerts are waiting. By the next one, it may be day again, or another night, or a
 * phone may have flown to another time zone.
 */
export async function noteEvening(context: Context): Promise<void> {
  const { db, userId, now } = context
  const { notifications, timeZone } = await readSettings(db, userId)
  const evening = quietSince(notifications, timeZone, now()) ?? null
  const noted = (await readValue<number | null>(db, userId, eveningKey)) ?? null
  if ((evening === null) !== (noted === null)) await saveValue(context, eveningKey, evening)
}

interface Raised {
  id: string
  articleId: string
  status: NoticeStatus
  feedId: string
  outlet: string
  /** Whether an AI may read a feed of emails. */
  outside: number | null
  isRead: number
}

async function judgeAgain(
  context: Context,
  rule: Form,
  before: string | undefined,
  { since, evening }: { since: number; evening: number },
): Promise<void> {
  const { db, userId, now } = context
  const time = now()
  // Nobody was told about what waits for an AI either, however long ago it came. A later time than now is from a clock
  // that was ahead, and that alert was told long ago.
  const raised = await db.all<Raised>(
    `SELECT n.id, n.article_id AS articleId, n.status, a.feed_id AS feedId, coalesce(s.title, f.title) AS outlet,
      s.options ->> 'outside' AS outside, ifnull(m.read, 0) AS isRead FROM notices n
      JOIN articles a ON a.id = n.article_id JOIN feeds f ON f.id = a.feed_id
      LEFT JOIN subscriptions s ON s.user_id = n.user_id AND s.feed_id = a.feed_id
      LEFT JOIN marks m ON m.user_id = n.user_id AND m.article_id = a.id
      WHERE n.user_id = ? AND n.rule_id = ? AND n.kind = 'alert' AND n.created_at <= ? AND ifnull(m.muted, 0) = 0
      AND (n.status = 'asking' OR (n.status IN ('new', 'held', 'withdrawn') AND n.created_at >= ?))
      ORDER BY n.created_at, n.id`,
    [userId, rule.id, time, evening],
  )
  const spec = rule.isOn ? readSpec(rule.spec) : undefined
  const answered = before && readSpec(before)?.question
  const known = new Set(raised.map(({ articleId }) => articleId))
  const found = spec ? await findSince(context, spec, [...known], since) : new Set<string>()
  const counted = raised.filter(({ status }) => status === 'new').length
  let left = spec ? (await alertsLeft(db, userId, rule.id, spec, time)) + counted : 0
  const statusOf = ({ articleId, status, feedId, outside, isRead }: Raised): NoticeStatus => {
    // While an alert is paused, no AI is asked, and after that it goes on where it was.
    if (!spec && status === 'asking') return status
    const wanted = spec && found.has(articleId) && askable({ id: feedId }, { outside }, spec)
    if (!wanted) return 'withdrawn'
    const isAnswered = status !== 'withdrawn' && wanted.question === answered
    if (status === 'asking' || (wanted.question && !isAnswered)) return 'asking'
    if (left-- <= 0) return 'held'
    return isRead ? 'seen' : 'new'
  }
  await runAll(
    db,
    // Someone may have seen it in the meantime.
    raised.map((one) => ({
      sql: 'UPDATE notices SET status = ?, body = ? WHERE id = ? AND status = ?',
      params: [statusOf(one), `${rule.name} · ${one.outlet}`, one.id, one.status],
    })),
  )
  const others = [...found].filter((id) => !known.has(id))
  if (!spec || others.length === 0) return
  const missing = await db.all<Hit & Pick<Raised, 'feedId' | 'outlet' | 'outside'>>(
    `SELECT a.id, coalesce(t.title, a.title) AS title, a.story_id AS storyId, a.feed_id AS feedId,
      coalesce(s.title, f.title) AS outlet, s.options ->> 'outside' AS outside FROM articles a
      CROSS JOIN feeds f ON f.id = a.feed_id CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id
      LEFT JOIN ai_texts t ON t.user_id = s.user_id AND t.article_id = a.id AND t.hidden = 0
      WHERE ${isNews} AND a.id IN (SELECT value FROM json_each(?))
      AND a.id NOT IN (SELECT article_id FROM notices WHERE user_id = s.user_id AND rule_id = ? AND article_id IS NOT NULL)
      ORDER BY a.published_at DESC, a.id`,
    [userId, JSON.stringify(others), rule.id],
  )
  // One feed after the other, so that an alert counts for the next one: one for each story, and so many a day.
  for (const hits of Map.groupBy(missing, ({ feedId }) => feedId).values()) {
    const [feed] = hits
    const wanted = feed && askable({ id: feed.feedId }, feed, spec)
    if (!wanted) continue
    const teller = { user_id: userId, id: rule.id, name: rule.name, outlet: feed.outlet }
    await runAll(db, await alerts(db, teller, wanted, hits, time))
  }
}
