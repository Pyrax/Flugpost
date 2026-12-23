import type { System } from '../context.ts'
import { first, type Statement } from '../db.ts'
import { readSettings } from '../settings.ts'

export interface Usage {
  input: number
  output: number
  /** In US dollars, when the service reports it. */
  cost?: number
}

const month = (now: number) => new Date(now).toISOString().slice(0, 7)

export const usageStatement = (
  userId: string,
  model: string,
  purpose: string,
  usage: Usage,
  now: number,
): Statement => ({
  sql: `INSERT INTO ai_usage (user_id, month, model, purpose, calls, input, output, cost) VALUES (?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT (user_id, month, model, purpose) DO UPDATE SET calls = calls + 1, input = input + excluded.input,
    output = output + excluded.output, cost = cost + excluded.cost`,
  params: [userId, month(now), model, purpose, usage.input, usage.output, usage.cost ?? 0],
})

export async function tokensThisMonth(system: System, userId: string): Promise<number> {
  const row = await first<{ total: number | null }>(
    system.db,
    'SELECT sum(input + output) AS total FROM ai_usage WHERE user_id = ? AND month = ?',
    [userId, month(system.now())],
  )
  return row?.total ?? 0
}

export async function hasBudget(system: System, userId: string): Promise<boolean> {
  const { ai } = await readSettings(system.db, userId)
  return ai.monthlyTokens === 0 || (await tokensThisMonth(system, userId)) < ai.monthlyTokens
}

export interface UsageRow extends Required<Usage> {
  model: string
  purpose: string
  calls: number
}

export const usageThisMonth = (system: System, userId: string) =>
  system.db.all<UsageRow>(
    `SELECT model, purpose, calls, input, output, cost FROM ai_usage WHERE user_id = ? AND month = ?
      ORDER BY input + output DESC`,
    [userId, month(system.now())],
  )
