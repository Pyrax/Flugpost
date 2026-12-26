import { z } from 'zod'

const color = z
  .string()
  .regex(/^(#[0-9a-f]{3,8}|(rgb|hsl|oklch|oklab|color)\([\w\s.,%/+-]+\))$/i, 'Use a CSS color.')
const colors = z.record(z.string().regex(/^[a-z][a-zA-Z0-9-]{0,30}$/), color)

const value = z.union([z.string().max(20_000), z.number(), z.boolean()])

/** One thing a person can set for a plugin. The app draws the field. */
const setting = z.object({
  id: z.string().regex(/^[a-zA-Z][\w]{0,30}$/),
  label: z.string().min(1).max(80),
  hint: z.string().max(200).default(''),
  /** `address` is a service of the person's own: the code may contact it once it is filled in. */
  kind: z.enum(['text', 'lines', 'password', 'number', 'switch', 'choice', 'address']),
  /** For a choice: the value and its name. */
  options: z
    .array(z.tuple([z.string().max(100), z.string().max(80)]))
    .max(30)
    .default([]),
  default: value.default(''),
})

/** What a plugin says about itself. The person sees all of it before installing. */
export const manifestSchema = z.object({
  flugpost: z.literal(1).describe('Version of the plugin format'),
  id: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/,
      'Use small letters, digits and hyphens for the id.',
    ),
  name: z.string().trim().min(1).max(60),
  version: z.string().max(20),
  description: z.string().max(300).default(''),
  author: z.string().max(80).default(''),
  homepage: z.url({ protocol: /^https$/ }).optional(),
  /** Commands the code may call. */
  commands: z.array(z.string()).max(40).default([]),
  /** Hosts the code may contact, such as api.example.com. */
  hosts: z
    .array(
      z.string().regex(/^(\*\.)?[a-z0-9.-]+\.[a-z]{2,}$/i, 'Name hosts such as api.example.com.'),
    )
    .max(10)
    .default([]),
  hooks: z
    .object({
      /** Buttons in the menu of an article. The code gets the article as Markdown. */
      articleActions: z
        .array(z.object({ id: z.string().max(40), title: z.string().min(1).max(40) }))
        .max(5)
        .default([]),
      /** A page of its own in the sidebar. */
      page: z.object({ title: z.string().min(1).max(30) }).optional(),
      /** A place of its own below the text of an article. It stays hidden while the code shows nothing. */
      articlePanel: z.boolean().default(false),
      /** Called with the articles that arrived. */
      newArticles: z.boolean().default(false),
    })
    .prefault({}),
  settings: z.array(setting).max(12).default([]),
  /** A theme needs no code: it takes the layout of a built-in theme and changes its colors. */
  theme: z
    .object({
      base: z.enum([
        'altitude',
        'night-market',
        'airship',
        'station',
        'archive',
        'globe',
        'circuit',
        'data-center',
      ]),
      /** False puts a calm color in the place of the picture. The color is `scrim`. */
      picture: z.boolean().default(true),
      light: colors.default({}),
      dark: colors.default({}),
    })
    .optional(),
  code: z.string().max(400_000).default(''),
  /** Address of the code, relative to the manifest, when it is not part of it. */
  main: z.string().max(300).optional(),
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
