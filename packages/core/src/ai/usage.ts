import { type System, UserError } from '../context.ts'
import { first, type Statement } from '../db.ts'
import { readSettings } from '../settings.ts'
import { type Model, readShared } from './connections.ts'
import { isSmall } from './device.ts'

export interface Usage {
  input: number
  output: number
  /** In US dollars, when the service reports it. */
  cost?: number
}

export const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7)

export const nameOf = ({ model, provider }: Model) => model || provider.name

export const usageStatement = (
  userId: string,
  target: Model,
  purpose: string,
  usage: Usage,
  now: number,
): Statement => ({
  sql: `INSERT INTO ai_usage (user_id, month, model, purpose, shared, calls, input, output, cost) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT (user_id, month, model, purpose, shared) DO UPDATE SET calls = calls + 1, input = input + excluded.input,
    output = output + excluded.output, cost = cost + excluded.cost`,
  params: [
    userId,
    monthOf(now),
    nameOf(target),
    purpose,
    target.shared ? 1 : 0,
    usage.input,
    usage.output,
    usage.cost ?? 0,
  ],
})

export async function tokensThisMonth(
  system: System,
  userId: string,
  onlyShared = false,
): Promise<number> {
  const row = await first<{ total: number | null }>(
    system.db,
    'SELECT sum(input + output) AS total FROM ai_usage WHERE user_id = ? AND month = ? AND shared >= ?',
    [userId, monthOf(system.now()), onlyShared ? 1 : 0],
  )
  return row?.total ?? 0
}

/** Which limit is reached: the one a person set for themselves, or the one of the administrator for shared AI. */
async function limitReached(
  system: System,
  userId: string,
  target: Model,
): Promise<'own' | 'shared' | undefined> {
  if (isSmall(target)) return undefined
  const { ai } = await readSettings(system.db, userId)
  if (ai.monthlyTokens > 0 && (await tokensThisMonth(system, userId)) >= ai.monthlyTokens)
    return 'own'
  const shared = target.shared && (await readShared(system)).monthlyTokens
  return shared && (await tokensThisMonth(system, userId, true)) >= shared ? 'shared' : undefined
}

export const hasBudget = async (system: System, userId: string, target: Model) =>
  !(await limitReached(system, userId, target))

/** The apps know by the 402 that the settings of AI help. */
export async function needBudget(system: System, userId: string, target: Model): Promise<void> {
  const limit = await limitReached(system, userId, target)
  if (limit === 'own')
    throw new UserError('The monthly AI limit is reached. You can raise it in the settings.', 402)
  if (limit === 'shared')
    throw new UserError(
      'Your monthly share of the AI on this server is used up. You can connect an AI of your own.',
      402,
    )
}

interface UsageRow extends Required<Usage> {
  model: string
  purpose: string
  calls: number
}

export const usageThisMonth = (system: System, userId: string) =>
  system.db.all<UsageRow>(
    `SELECT model, purpose, sum(calls) AS calls, sum(input) AS input, sum(output) AS output, sum(cost) AS cost
      FROM ai_usage WHERE user_id = ? AND month = ? GROUP BY model, purpose HAVING sum(input + output) > 0 ORDER BY sum(input + output) DESC`,
    [userId, monthOf(system.now())],
  )
