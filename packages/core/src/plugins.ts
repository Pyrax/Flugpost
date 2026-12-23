import { z } from 'zod'

const color = z
  .string()
  .regex(/^(#[0-9a-f]{3,8}|(rgb|hsl|oklch|oklab|color)\([\w\s.,%/+-]+\))$/i, 'Use a CSS color.')
const colors = z.record(z.string().regex(/^[a-z][a-zA-Z0-9-]{0,30}$/), color)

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
      /** Called with the articles that arrived. */
      newArticles: z.boolean().default(false),
    })
    .prefault({}),
  /** A theme needs no code: it takes the layout of a built-in theme and changes its colors. */
  theme: z
    .object({
      base: z.enum(['altitude', 'night-market', 'airship', 'station', 'archive']),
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
  installedAt: z.number(),
})
export type Plugin = z.infer<typeof installedSchema>

export const pluginsKey = 'plugins'
