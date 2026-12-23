import { z } from 'zod'
import { type Db, marks } from './db.ts'

const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

/** Every setting with its default. The settings page, the AI chat and sync all read this one definition. */
export const settingsShape = {
  theme: z.string().default('par-avion').describe('Theme id, such as par-avion or nachtflug'),
  mode: z.enum(['system', 'light', 'dark']).default('system').describe('Light or dark appearance'),
  sounds: z.boolean().default(true).describe('Play the sounds of the theme'),
  volume: z.number().min(0).max(1).default(0.5),
  textSize: z.enum(['small', 'medium', 'large', 'huge']).default('medium').describe('Text size in the reader'),
  list: z
    .object({
      title: z.boolean().default(true),
      summary: z.boolean().default(true),
      date: z.boolean().default(true),
      image: z.boolean().default(false),
      lines: z.number().int().min(1).max(6).default(2).describe('Longest summary in lines'),
    })
    .prefault({})
    .describe('What each row in an article list shows'),
  order: z.enum(['newest', 'oldest']).default('newest'),
  mergeStories: z.boolean().default(true).describe('Show the same story from several outlets as one row'),
  readOnScroll: z.boolean().default(false).describe('Mark articles as read when they scroll past'),
  openOriginal: z.boolean().default(false).describe('Open articles on their website instead of the reader'),
  refreshMinutes: z.number().int().min(15).max(1440).default(30).describe('Shortest time between two visits to a feed'),
  keepDays: z.number().int().min(0).max(3650).default(90).describe('Days to keep read articles. 0 keeps everything'),
  notifications: z
    .object({
      enabled: z.boolean().default(false),
      detail: z.enum(['count', 'titles', 'summaries']).default('titles').describe('What a notification contains'),
      everyMinutes: z.number().int().min(15).max(10_080).default(240).describe('Shortest time between two notifications'),
      quietFrom: hour.default('22:00'),
      quietTo: hour.default('07:00'),
      quiet: z.boolean().default(true).describe('Hold notifications during quiet hours'),
      channels: z.array(z.enum(['app', 'push', 'email'])).default(['app']),
    })
    .prefault({}),
  timeZone: z.string().default('UTC').describe('IANA time zone, used for quiet hours and summaries'),
} as const

export const settingsSchema = z.object(settingsShape)
export type Settings = z.infer<typeof settingsSchema>
export type SettingKey = keyof Settings

export async function readSettings(db: Db, userId: string): Promise<Settings> {
  const keys = Object.keys(settingsShape)
  const rows = await db.all<{ key: string; value: string }>(
    `SELECT key, value FROM settings WHERE user_id = ? AND key IN (${marks(keys.length)})`,
    [userId, ...keys],
  )
  const stored: Record<string, unknown> = {}
  for (const row of rows) {
    const parsed = settingsShape[row.key as SettingKey].safeParse(JSON.parse(row.value))
    if (parsed.success) stored[row.key] = parsed.data
  }
  return settingsSchema.parse(stored)
}

export async function readValue<T>(db: Db, userId: string, key: string): Promise<T | undefined> {
  const [row] = await db.all<{ value: string }>('SELECT value FROM settings WHERE user_id = ? AND key = ?', [userId, key])
  return row ? (JSON.parse(row.value) as T) : undefined
}

export const writeValue = (userId: string, key: string, value: unknown, now: number) => ({
  sql: `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  params: [userId, key, JSON.stringify(value), now],
})
