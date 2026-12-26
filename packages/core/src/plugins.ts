import { z } from 'zod'

export const color = z
  .string()
  .regex(/^(#[0-9a-f]{3,8}|(rgb|hsl|oklch|oklab|color)\([\w\s.,%/+-]+\))$/i, 'Use a CSS color.')
export const colors = z.record(z.string().regex(/^[a-z][a-zA-Z0-9-]{0,30}$/), color)

const value = z.union([z.string().max(20_000), z.number(), z.boolean()])

/** One thing a person can set for a plugin. The app draws the field. */
const setting = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z][\w]{0,30}$/)
    .describe('The code finds the value under this name in flugpost.settings'),
  label: z.string().min(1).max(80).describe('What stands above the field'),
  hint: z.string().max(200).default('').describe('What stands below the field'),
  kind: z
    .enum(['text', 'lines', 'password', 'number', 'switch', 'choice', 'address'])
    .describe(
      "address is a service of the person's own: the code may contact it once the person has entered it. A default does not count, so name an example in hint.",
    ),
  options: z
    .array(z.tuple([z.string().max(100), z.string().max(80)]))
    .max(30)
    .default([])
    .describe(
      'For a choice: pairs of a value and its name. Name one of the values as default, or the code gets an empty text until the person chooses.',
    ),
  default: value.default('').describe('The value until the person chooses another one'),
})

/** What a plugin says about itself. The person sees all of it before installing. */
export const manifestSchema = z.object({
  flugpost: z.literal(1).describe('Version of the plugin format'),
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'Use small letters, digits and hyphens for the id.')
    .describe('Another version of the plugin has the same one'),
  name: z.string().trim().min(1).max(60),
  version: z.string().max(20).describe('Such as 1.0.0'),
  description: z.string().max(300).default('').describe('What it is good for, in plain words'),
  author: z.string().max(80).default(''),
  homepage: z.url({ protocol: /^https$/ }).optional(),
  commands: z.array(z.string()).max(40).default([]).describe('Commands the code may call'),
  hosts: z
    .array(
      z
        .string()
        .regex(/^(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i, 'Name hosts such as api.example.com.')
        // As every address has it, whatever someone types.
        .toLowerCase(),
    )
    .max(10)
    .default([])
    .describe('Hosts the code may contact, such as api.example.com or *.example.com'),
  hooks: z
    .object({
      articleActions: z
        .array(z.object({ id: z.string().max(40), title: z.string().min(1).max(40) }))
        .max(5)
        .default([])
        .describe('Entries in the menu of an article. The code gets the article as Markdown.'),
      page: z
        .object({ title: z.string().min(1).max(30) })
        .optional()
        .describe('A page of its own'),
      articlePanel: z
        .boolean()
        .default(false)
        .describe(
          'A place of its own below the text of an article. It stays hidden while the code shows nothing.',
        ),
      newArticles: z
        .boolean()
        .default(false)
        .describe('Calls the code with articles that arrive while the app is open'),
    })
    .prefault({})
    .describe('Where the plugin appears, and when its code is called'),
  settings: z.array(setting).max(12).default([]).describe('Fields for the person to fill in'),
  theme: z
    .object({
      base: z
        .enum([
          'altitude',
          'night-market',
          'airship',
          'station',
          'archive',
          'globe',
          'circuit',
          'data-center',
        ])
        .describe('The built-in theme whose layout it takes'),
      picture: z.boolean().default(true).describe('False leaves the picture out'),
      light: colors.default({}).describe('Colors that differ from the built-in theme by day'),
      dark: colors.default({}).describe('Colors that differ from the built-in theme by night'),
    })
    .optional()
    .describe('A theme needs no code: it changes the colors of a built-in theme'),
  code: z.string().max(400_000).default('').describe('The code itself, instead of main'),
  main: z
    .string()
    .max(300)
    .optional()
    .describe('Address of the code, relative to the manifest, instead of code'),
})
export type Manifest = z.infer<typeof manifestSchema>

export const installedSchema = manifestSchema.omit({ main: true }).extend({
  source: z.string().nullable(),
  enabled: z.boolean(),
  /** What the person chose in the settings of this plugin. */
  values: z.record(z.string(), value).default({}),
  installedAt: z.number(),
})
export type Plugin = z.infer<typeof installedSchema>

export const pluginsKey = 'plugins'

/** Where a plugin keeps what it wants to find again. */
export const memoryKey = (id: string) => `plugin:${id}`
