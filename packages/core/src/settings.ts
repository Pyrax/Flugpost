import { z } from 'zod'
import { type Context, UserError } from './context.ts'
import type { Db, Statement } from './db.ts'
import { isRecord } from './fields.ts'

const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 07:30.')

/** Choices that exist for everything, for one folder and for one feed. The closest one wins. */
export const aiChoices = z.object({
  titles: z
    .enum(['never', 'clickbait', 'always'])
    .nullish()
    .describe('Rewrite titles never, only when they are clickbait, or always'),
  summaries: z.boolean().nullish().describe('Write a short summary for each article'),
  language: z
    .string()
    .max(40)
    .nullish()
    .describe(
      'Rewrite titles and summaries from other languages into this one, such as English. Empty for never.',
    ),
  articles: z
    .boolean()
    .nullish()
    .describe('Translate whole articles into this language as soon as they are opened'),
  instructions: z.string().max(2000).nullish().describe('Extra wishes for the AI, in plain words'),
})
export type AiChoices = z.infer<typeof aiChoices>

function isTimeZone(name: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }))
  } catch {
    return false
  }
}

export const timeZoneSchema = z
  .string()
  .refine(isTimeZone, 'Use a time zone such as Europe/Berlin.')

/** Every setting with its default. The settings page, the AI chat and sync all read this one definition. */
const settingsSchema = z.object({
  theme: z
    .string()
    .default('airship')
    .describe('Theme: the id of one in extras.list, such as airship, nord or that of a plugin'),
  mode: z.enum(['system', 'light', 'dark']).default('system').describe('Light or dark appearance'),
  sounds: z.boolean().default(true).describe('Play the sounds of the theme'),
  volume: z.number().min(0).max(1).default(0.5),
  textSize: z.enum(['small', 'medium', 'large', 'huge']).default('medium'),
  justify: z
    .boolean()
    .default(false)
    .describe('Set titles and texts of articles in lines of equal length'),
  ownLook: z
    .boolean()
    .default(false)
    .describe(
      'Only for this device or browser: theme, mode, textSize and justify are its own. Changing them then changes no other device. Off brings back the look that the others share',
    ),
  list: z
    .object({
      title: z.boolean().default(true),
      summary: z.boolean().default(true),
      date: z.boolean().default(true),
      image: z.boolean().default(false),
      minutes: z.boolean().default(true).describe('Estimated reading time'),
      lines: z.number().int().min(1).max(6).default(2).describe('Longest summary in lines'),
    })
    .prefault({})
    .describe('What each row in an article list shows'),
  order: z.enum(['newest', 'oldest']).default('newest'),
  mergeStories: z
    .boolean()
    .default(true)
    .describe('Show the same story from several outlets as one row'),
  readOnScroll: z.boolean().default(false).describe('Mark articles as read when they scroll past'),
  openOriginal: z
    .boolean()
    .default(false)
    .describe('Open articles on their website instead of the reader'),
  wholeArticles: z
    .boolean()
    .default(true)
    .describe(
      'When a feed sends only a teaser, load the whole article below it right away. Without it, a button loads it on demand',
    ),
  pictures: z
    .enum(['always', 'wifi', 'never'])
    .default('wifi')
    .describe(
      'When pictures inside articles load, to save mobile data: always, only on Wi-Fi, or never, which leaves only the text. The title picture always loads, and any other with a tap',
    ),
  previews: z
    .boolean()
    .default(true)
    .describe('Look up missing pictures and teasers on the website of an article'),
  refreshMinutes: z
    .number()
    .int()
    .min(0)
    .max(1440)
    .refine((minutes) => minutes === 0 || minutes >= 15, 'Use 0 or at least 15 minutes.')
    // The same for a JSON Schema.
    .meta({ not: { minimum: 1, maximum: 14 } })
    .default(0)
    .describe(
      'Shortest time between two visits to a feed. At least 15, or 0 to let Flugpost decide: each feed is checked when it usually has news, on a server up to every 5 minutes, in an app up to every 30',
    ),
  wifiOnly: z
    .boolean()
    .default(false)
    .describe(
      'Only in the app on a phone, and only for this phone: load news only on Wi-Fi. On mobile data they come when the person asks for them, while syncing and the AI go on',
    ),
  keepDays: z
    .number()
    .int()
    .min(0)
    .max(3650)
    .default(90)
    .describe('Days to keep read articles. 0 keeps everything'),
  keepUnreadDays: z
    .number()
    .int()
    .min(0)
    .max(3650)
    .default(365)
    .describe('Days to keep unread articles, at least as long as read ones. 0 keeps them all'),
  notifications: z
    .object({
      enabled: z.boolean().default(false),
      detail: z
        .enum(['count', 'titles', 'summaries'])
        .default('titles')
        .describe('What a notification contains'),
      everyMinutes: z
        .number()
        .int()
        .min(15)
        .max(10_080)
        .default(240)
        .describe('Shortest time between two notifications'),
      quietFrom: hour.default('22:00'),
      quietTo: hour.default('07:00'),
      quiet: z.boolean().default(true).describe('Hold notifications during quiet hours'),
      alertsAnytime: z.boolean().default(false).describe('Alerts come even during quiet hours'),
      channels: z
        .array(z.enum(['app', 'push']))
        .default(['app'])
        .describe(
          'app: while Flugpost is open. push: browser push. Other services are connections of their own.',
        ),
    })
    .prefault({}),
  ai: aiChoices
    .extend({
      titles: z.enum(['never', 'clickbait', 'always']).default('clickbait'),
      summaries: z.boolean().default(false),
      language: z.string().max(40).default(''),
      articles: z.boolean().default(false),
      instructions: z.string().max(2000).default(''),
      briefing: z
        .boolean()
        .default(true)
        .describe('Write a short briefing on Home about what is new since the last visit'),
      monthlyTokens: z
        .number()
        .int()
        .min(0)
        .default(3_000_000)
        .describe('AI stops for the month after this many tokens. 0 means no limit.'),
    })
    .prefault({}),
  digests: z
    .object({
      daily: z.boolean().default(true),
      weekly: z.boolean().default(false),
      monthly: z.boolean().default(false),
      at: hour.default('07:00'),
      topics: z
        .array(z.string().trim().min(1).max(80))
        .max(12, 'At most 12 topics fit.')
        .default([])
        .describe('A daily summary for each of these topics'),
      notify: z.boolean().default(true),
      home: z
        .boolean()
        .default(true)
        .describe('The front page shows the beginning of the newest one by an AI'),
    })
    .prefault({})
    .describe('Summaries written on a schedule'),
  markdown: z
    .object({
      folder: z
        .string()
        .max(500)
        .default('')
        .describe('Folder for Markdown files, such as a folder in an Obsidian vault'),
      vault: z
        .string()
        .max(200)
        .default('')
        .describe('Name of the Obsidian vault for "Open in Obsidian"'),
      tags: z
        .array(z.string().trim().min(1).max(60))
        .max(20, 'At most 20 tags fit.')
        .default(['flugpost']),
      fullText: z.boolean().default(true).describe('Save the whole article, not only its summary'),
      summaries: z.boolean().default(true).describe('Save summaries too'),
    })
    .prefault({})
    .describe('Bookmarks, notes and summaries as Markdown files'),
  shareLinks: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Enter a name.').max(40),
        url: z
          .string()
          .trim()
          .max(500)
          .regex(/^https?:\/\/\S*\{(url|title|text)\}/, 'Use an address with {url} in it.'),
      }),
    )
    .max(20)
    .default([])
    .describe(
      'Own links in the menu of an article, such as https://example.org/save?u={url}&t={title}',
    ),
  timeZone: timeZoneSchema
    .default('UTC')
    .describe('IANA time zone, used for quiet hours and summaries'),
})
export type Settings = z.infer<typeof settingsSchema>

type DeepPartial<T> = T extends (infer Item)[]
  ? Item[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T

/** The same shape without defaults, so that a change contains only what was sent. */
export const withoutDefaults = (schema: z.ZodType): z.ZodType => {
  if (schema instanceof z.ZodDefault || schema instanceof z.ZodPrefault) {
    const inner = withoutDefaults(schema.unwrap() as z.ZodType)
    return schema.description ? inner.describe(schema.description) : inner
  }
  if (!(schema instanceof z.ZodObject)) return schema
  const shape = Object.entries(schema.shape as Record<string, z.ZodType>).map(([key, value]) => [
    key,
    withoutDefaults(value).optional(),
  ])
  return z.object(Object.fromEntries(shape))
}
export const settingsPatch = withoutDefaults(settingsSchema) as z.ZodType<
  DeepPartial<Settings>,
  DeepPartial<Settings>
>

/** Each value is stored on its own, also in a group, such as "ai.language". So two devices can change different ones. */
export const settingRows = (settings: Record<string, unknown>): [key: string, value: unknown][] =>
  Object.entries(settings)
    .flatMap(([key, value]): [string, unknown][] =>
      isRecord(value)
        ? Object.entries(value).map(([name, one]) => [`${key}.${name}`, one])
        : [[key, value]],
    )
    .filter(([, value]) => value !== undefined)

/** A map, because a file from elsewhere may name "constructor", which every object has. */
export const rowSchemas = new Map<string, z.ZodType>(
  Object.entries(settingsSchema.shape).flatMap(([key, schema]): [string, z.ZodType][] =>
    schema instanceof z.ZodPrefault
      ? Object.entries(schema.unwrap().shape).map(([name, one]) => [`${key}.${name}`, one])
      : [[key, schema]],
  ),
)

/** For work of the engine, which needs no look. What a person sees or changes comes from `settingsHere`. */
export async function readSettings(db: Db, userId: string, ownKey = ''): Promise<Settings> {
  // Only a few settings differ from the defaults. What has a colon in its name is not a setting, and may be large.
  const rows = await db.all<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE user_id = ? AND (key NOT LIKE '%:%' OR key = ?)",
    [userId, ownKey],
  )
  const look = rows.find(({ key }) => key === ownKey)
  const own = Object.entries(look ? (JSON.parse(look.value) ?? {}) : {})
  const stored: Record<string, unknown> = {}
  // The last one counts.
  for (const row of [
    ...rows,
    ...own.map(([key, value]) => ({ key, value: JSON.stringify(value) })),
  ]) {
    const parsed = rowSchemas.get(row.key)?.safeParse(JSON.parse(row.value))
    if (!parsed?.success) continue
    const [key = '', name] = row.key.split('.')
    stored[key] = name ? { ...(stored[key] as object), [name]: parsed.data } : parsed.data
  }
  return settingsSchema.parse(stored)
}

/** What a device can have for itself, see `ownLook`. */
export const lookParts: readonly string[] = ['theme', 'mode', 'textSize', 'justify']

/** Never leaves the device. On a server, each browser is a device, with the id of its session behind this. */
export const lookKey = 'device:look'
export const lookKeyOf = ({ sessionId, look }: Context): string =>
  look ?? (sessionId ? `${lookKey}:${sessionId}` : lookKey)

/** The settings as they are on this device, which may have a look of its own. */
export const settingsHere = (context: Context): Promise<Settings> =>
  readSettings(context.db, context.userId, lookKeyOf(context))

/** Stores a change. A device that gets a look of its own begins with the one that it had so far. */
export async function changeStatements(
  context: Context,
  { ownLook, ...change }: DeepPartial<Settings>,
): Promise<Statement[]> {
  const { userId, now } = context
  const time = now()
  const before = await settingsHere(context)
  const isOwn = ownLook ?? before.ownLook
  const rows = settingRows(change)
  const own = rows.filter(([key]) => isOwn && lookParts.includes(key))
  const statements = rows
    .filter((row) => !own.includes(row))
    .map(([key, value]) => writeValue(userId, key, value, time))
  if (isOwn === before.ownLook && own.length === 0) return statements
  const kept = Object.entries(before).filter(([key]) => lookParts.includes(key))
  const look = isOwn ? { ownLook: true, ...Object.fromEntries([...kept, ...own]) } : null
  return [...statements, writeValue(userId, lookKeyOf(context), look, time)]
}

export async function readValue<T>(db: Db, userId: string, key: string): Promise<T | undefined> {
  const [row] = await db.all<{ value: string }>(
    'SELECT value FROM settings WHERE user_id = ? AND key = ?',
    [userId, key],
  )
  return row ? (JSON.parse(row.value) as T) : undefined
}

export const writeValue = (userId: string, key: string, value: unknown, now: number) => ({
  sql: `INSERT INTO settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  params: [userId, key, JSON.stringify(value), now],
})

export function saveValue(
  { db, userId, now }: Pick<Context, 'db' | 'userId' | 'now'>,
  key: string,
  value: unknown,
): Promise<void> {
  const { sql, params } = writeValue(userId, key, value, now())
  return db.run(sql, params)
}

/** Why a step in the background failed the last time, and until when it rests. */
export interface Trouble {
  message: string
  until: number
}

export const troubleOf = (error: unknown, until: number): Trouble => ({
  message: error instanceof UserError ? error.message : 'This failed for an unknown reason.',
  until,
})

export const troubleKey = (step: string) => `device:trouble:${step}`

export const readTrouble = (db: Db, userId: string, step: string) =>
  readValue<Trouble | null>(db, userId, troubleKey(step))
