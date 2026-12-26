import { z } from 'zod'
import { modelFor } from '../ai/connections.ts'
import { hasBudget } from '../ai/usage.ts'
import { command, UserError } from '../context.ts'
import { first } from '../db.ts'
import { isOnHome } from '../home.ts'
import { newId } from '../id.ts'
import {
  readSettings,
  readTrouble,
  readValue,
  saveValue,
  troubleKey,
  troubleOf,
} from '../settings.ts'
import {
  getSummary,
  listSummaries,
  makeSummary,
  markSummary,
  periodOf,
  type Summary,
  teaseSummary,
} from '../summaries.ts'
import { sinceOf, type Visit, visitKey } from '../visit.ts'

const kind = z.enum(['day', 'week', 'month', 'topic'])

const list = command({
  summary: 'List the summaries written so far, newest first',
  effect: 'read',
  input: z.object({ kind: kind.optional(), limit: z.number().int().min(1).max(2000).default(40) }),
  run: (context, { kind, limit }) => listSummaries(context, kind, limit),
})

const get = command({
  summary: 'Read one summary',
  effect: 'read',
  input: z.object({ id: z.string() }),
  run: (context, { id }) => getSummary(context, id),
})

const create = command({
  summary:
    'Write a summary of the last day, week or month, or of a topic within the last day, week or month',
  effect: 'write',
  input: z.object({
    period: z.enum(['day', 'week', 'month']).default('day'),
    topic: z.string().trim().max(80).optional(),
  }),
  async run(context, { period, topic }) {
    const range = periodOf(period, context.now())
    const summary = await makeSummary(
      context,
      topic ? { ...range, kind: 'topic', topic } : range,
      newId(context.now()),
    )
    if (!summary)
      throw new UserError(
        topic ? `Nothing about ${topic} arrived in this time.` : 'Nothing arrived in this time.',
      )
    return summary
  },
})

const teaser = command({
  summary: 'The beginning of the newest summary by an AI, and whether it was read',
  effect: 'read',
  input: z.object({}),
  run: teaseSummary,
})

const mark = command({
  summary: 'Record that someone opened a summary',
  effect: 'write',
  input: z.object({ id: z.string() }),
  run: (context, { id }) => markSummary(context, id),
})

const remove = command({
  summary: 'Delete a summary',
  effect: 'danger',
  input: z.object({ id: z.string() }),
  async run({ db, userId, now, changed }, { id }) {
    await db.run('UPDATE summaries SET deleted = 1, created_at = ? WHERE user_id = ? AND id = ?', [
      now(),
      userId,
      id,
    ])
    changed('summaries')
  },
})

const running = new Map<string, Promise<Summary | undefined>>()

const visit = command({
  summary:
    'The short briefing on what is new since the last visit. Needs an AI. Written once for each visit, by the first call after it, which uses tokens.',
  effect: 'read',
  input: z.object({}),
  async run(context): Promise<Summary | null> {
    const { db, userId, now } = context
    const [visit, { ai }, model] = await Promise.all([
      readValue<Visit>(db, userId, visitKey),
      readSettings(db, userId),
      modelFor(context, userId, 'chat'),
    ])
    const before = visit && sinceOf(visit, now())
    if (!ai.briefing || !before || !model) return null
    const id = `visit-${before}`
    const existing = await first(
      db,
      'SELECT 1 AS yes FROM summaries WHERE user_id = ? AND id = ?',
      [userId, id],
    )
    if (existing) return getSummary(context, id)
    // The list of titles that stands in for a summary would only say what stands below the briefing on Home anyway.
    if (!(await hasBudget(context, userId, model))) return null
    const since = Math.max(before, now() - 3 * 86_400_000)
    const fresh = await first<{ count: number }>(
      db,
      `SELECT count(*) AS count FROM articles a JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
        WHERE a.published_at > ? AND ${isOnHome('s.feed_id', '?')}`,
      [userId, since, userId],
    )
    if ((fresh?.count ?? 0) < 5) return null
    const key = `${userId} ${id}`
    // Two open windows ask at the same time. They share one answer.
    const work =
      running.get(key) ??
      makeSummary(context, { kind: 'visit', from: since, to: now() }, id)
        .catch(async (error) => {
          // Home goes without one then, so the settings say why. The other summaries rest no longer and no shorter.
          const trouble = await readTrouble(db, userId, 'summaries')
          const next = troubleOf(error, trouble?.until ?? now())
          await saveValue(context, troubleKey('summaries'), next)
          throw error
        })
        .finally(() => running.delete(key))
    running.set(key, work)
    return (await work) ?? null
  },
})

export const summaryCommands = {
  'summaries.list': list,
  'summaries.get': get,
  'summaries.create': create,
  'summaries.remove': remove,
  'summaries.mark': mark,
  'summaries.teaser': teaser,
  'summaries.visit': visit,
}
