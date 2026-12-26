// What the files in schemas/ say. packages/core/test/schemas.test.ts writes them: pnpm test -u
import { z } from 'zod'
import { type Colors, themes } from '../../themes/src/index.ts'
import { feedOptions } from '../src/commands/feeds.ts'
import { folderOptions } from '../src/commands/folders.ts'
import { mayUse } from '../src/commands/plugins.ts'
import type { Command } from '../src/context.ts'
import { commands, describeCommands } from '../src/engine.ts'
import { color, colors, manifestSchema } from '../src/plugins.ts'
import { ruleSpec } from '../src/rules.ts'
import { rowSchemas } from '../src/settings.ts'
import { isPrivate, snapshotSchema } from '../src/snapshot.ts'

/** Where every push to main puts the files, see apps/web/vite.config.ts. Others name these addresses, so they stay. */
const website = 'https://pyrax.github.io/Flugpost/schemas/'

/** For a pattern that takes small and capital letters. JSON Schema has no flag for that, and Zod only leaves it out. */
const inBothCases = (pattern: string) =>
  pattern.replace(/\\.|\[(?:\\.|[^\]])*\]|[a-z]/gi, (part) => {
    if (part.startsWith('\\')) return part
    const both = (letters: string) => letters.toLowerCase() + letters.toUpperCase()
    return part.startsWith('[')
      ? part.replace(/\\.|[a-z]-[a-z]|[a-z]/gi, (one) => (one.startsWith('\\') ? one : both(one)))
      : `[${both(part)}]`
  })

/** `isClosed` refuses fields that Flugpost does not know. */
const toJson = (schema: z.ZodType, { isClosed = false } = {}) =>
  z.toJSONSchema(schema, {
    // What someone writes, so whatever has a default can be left out.
    io: 'input',
    // The latest one that all editors know.
    target: 'draft-7',
    override({ zodSchema, jsonSchema }) {
      const { def } = zodSchema._zod
      for (const { _zod: check } of def.checks ?? []) {
        const { pattern } = check.def as { pattern?: RegExp }
        if (pattern?.flags.includes('i') && jsonSchema.pattern === pattern.source)
          jsonSchema.pattern = inBothCases(pattern.source)
      }
      if ('protocol' in def && def.protocol instanceof RegExp) {
        // Addresses of real feeds have signs that `uri` refuses, such as "|".
        delete jsonSchema.format
        jsonSchema.pattern = def.protocol.source.replace(/\$$/, '://[^\\s/?#]+([/?#]|$)')
      }
      // Spaces are taken away before the length counts.
      if (
        jsonSchema.minLength === 1 &&
        def.checks?.some((one) => one._zod.def.check === 'overwrite')
      )
        jsonSchema.pattern ??= '\\S'
      // The pattern that Zod adds knows leap years and is longer than the rest.
      if (jsonSchema.format === 'date-time') delete jsonSchema.pattern
      if (isClosed && def.type === 'object') jsonSchema.additionalProperties ??= false
    },
  })

type Json = ReturnType<typeof toJson>

const fileOf = (
  name: string,
  title: string,
  description: string,
  { $schema, ...schema }: Json,
) => ({
  $schema,
  $id: website + name,
  title,
  description,
  ...schema,
})

/** The same list with more about what is in its entries. */
const withMore = <Shape extends z.ZodRawShape>(
  list: z.ZodArray<z.ZodObject<Shape>>,
  more: z.ZodRawShape,
) => {
  const next = z.array(list.element.extend(more))
  return list.description ? next.describe(list.description) : next
}

function exportSchema(name: string) {
  const { folders, feeds, rules, settings } = snapshotSchema.shape
  const known = [...rowSchemas].filter(([key]) => !isPrivate(key))
  // Only between devices.
  const file = snapshotSchema.omit({ isPart: true, thinker: true }).extend({
    folders: withMore(folders, { options: folderOptions }),
    feeds: withMore(feeds, {
      options: feedOptions.extend({
        aside: z
          .boolean()
          .optional()
          .describe('True for a feed that rests until the person brings it back'),
      }),
    }),
    rules: withMore(rules, {
      spec: ruleSpec.extend({
        feeds: ruleSpec.shape.feeds.describe(
          'Ids of feeds. Flugpost makes them from the address, see feedId in packages/core/src/feed/parse.ts. Empty means every feed.',
        ),
      }),
    }),
    settings: z.array(
      settings.element.meta({
        allOf: known.map(([key, value]) => {
          const { $schema: _, ...schema } = toJson(value)
          return {
            if: { properties: { key: { const: key } } },
            // biome-ignore lint/suspicious/noThenProperty: JSON Schema calls it that
            then: { properties: { value: schema } },
          }
        }),
      }),
    ),
  })
  return fileOf(
    name,
    'Flugpost export',
    'What “Export everything” saves and “Import” takes. Times are in milliseconds since 1970. Of two entries for the same thing, the later one counts, but an import also brings back what was removed since then. Fields that Flugpost does not know have no effect.',
    toJson(file),
  )
}

/** The words beside `Colors`, for those who write a theme. */
const aboutColors: Record<keyof Colors, string> = {
  bg: 'The page behind everything',
  panel: 'Lists, readers and cards',
  raised: 'Things on a panel: fields, menus, selected rows',
  ink: 'Text',
  muted: 'Text that matters less',
  line: 'Lines between things',
  accent: 'Links, buttons and what is chosen',
  onAccent: 'Text on the color accent',
  ai: 'Everything written or changed by AI',
  alert: 'Alerts and warnings',
  alertFill: 'Areas behind an alert',
  onAlertFill: 'Text on the color alertFill',
  onScene: 'Text that lies directly on the picture',
  onSceneMuted: 'Text on the picture that matters less',
  onSceneAccent: 'What is chosen or new, on the picture',
  scrim:
    'Laid over the picture where text needs calm, and in its place without one. station, archive and night-market do not use it.',
}

function pluginSchema(name: string) {
  const ofTheme = manifestSchema.shape.theme.unwrap()
  const named = (about = '') =>
    z
      .object(
        Object.fromEntries(
          Object.entries(aboutColors).map(([id, text]) => [id, color.optional().describe(text)]),
        ),
      )
      .catchall(color)
      .meta({ description: about, propertyNames: toJson(colors).propertyNames })
      .optional()
  const { light, dark, base } = ofTheme.shape
  const about = new Map(themes.map(({ id, about }) => [id, about]))
  const usable = Object.entries(commands as unknown as Record<string, Command>)
    .filter(([id, command]) => mayUse(id, command))
    .map(([id, { summary }]) => z.literal(id).describe(summary))
  const manifest = manifestSchema.extend({
    $schema: z.string().optional().describe('Address of this schema, for editors'),
    commands: z
      .array(z.union(usable))
      .max(40)
      .optional()
      .describe(manifestSchema.shape.commands.description ?? ''),
    theme: ofTheme
      .extend({
        base: z
          .union(base.options.map((id) => z.literal(id).describe(about.get(id) ?? '')))
          .describe(base.description ?? ''),
        light: named(light.description),
        dark: named(dark.description),
      })
      .optional()
      .describe(manifestSchema.shape.theme.description ?? ''),
  })
  return fileOf(
    name,
    'Flugpost plugin or theme',
    'The manifest of a plugin or theme, see https://github.com/Pyrax/Flugpost/blob/main/docs/plugins.md',
    toJson(manifest, { isClosed: true }),
  )
}

/** What `payloadOf` in connectors/automation.ts returns. */
export const webhook = z.object({
  id: z
    .string()
    .describe(
      'Of the article or summary, and the same when it is sent again, for example with a new note. An alert or message has an id of its own, also when its article comes later as a bookmark.',
    ),
  delivery: z
    .string()
    .describe(
      'Stays the same for every try to send the same thing. What comes with one that was received already can be left out.',
    ),
  kind: z
    .enum(['article', 'summary', 'alert', 'news'])
    .describe(
      'article: a bookmark, a note or what the person sent. alert: an article that an alert was looking for. news: a message about new articles. The test when a connection is made is an alert whose id begins with test-.',
    ),
  title: z.string(),
  url: z.string().nullable().describe('Address of the article. null where there is none'),
  text: z
    .string()
    .describe(
      'A short text without formatting, which can be empty. For an alert, the first line names the alert and the feed. For news, it can list titles.',
    ),
  markdown: z
    .string()
    .describe(
      'Everything there is. With a path, it is a whole file, for articles and summaries with properties at the top.',
    ),
  path: z.string().optional().describe('Where a file with this Markdown belongs'),
  tags: z.array(z.string()),
  note: z.string().optional().describe('What the person wrote about it'),
  outlet: z.string().optional().describe('Name of the feed'),
  author: z.string().nullish(),
  image: z.string().nullish().describe('Address of the title picture'),
  publishedAt: z.iso.datetime().optional(),
  ai: z.string().optional().describe('Says what an AI wrote here'),
  originalTitle: z.string().optional().describe('The title of the website, when title is by an AI'),
})

const webhookSchema = (name: string) =>
  fileOf(
    name,
    'Flugpost webhook',
    'What Flugpost sends to a webhook, n8n, Zapier, Make and Power Automate for each article, summary or message. Later versions can add fields.',
    toJson(webhook),
  )

const errorOf = (description: string) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
})
const effects = {
  read: 'Changes nothing that the person chose or wrote.',
  write: 'Changes something.',
  danger: 'Deletes something.',
}

/** The commands that a key opens. Zod already writes the kind of JSON Schema that OpenAPI 3.1 wants. */
const openApi = () => ({
  openapi: '3.1.0',
  info: {
    title: 'Flugpost',
    summary: 'The HTTP API of a Flugpost server',
    description:
      'Everything the app does with feeds, articles, summaries and settings. Each command is one address. See https://github.com/Pyrax/Flugpost/blob/main/docs/markdown.md#http-api',
    // Of this description. A server only has the commands of its own version.
    version: '1',
    license: { name: 'MIT', url: 'https://github.com/Pyrax/Flugpost/blob/main/LICENSE' },
  },
  servers: [
    {
      url: 'https://{host}',
      variables: { host: { default: 'news.example.org', description: 'Where your server is' } },
    },
  ],
  security: [{ key: [] }],
  paths: Object.fromEntries(
    describeCommands().map(({ name, summary, effect, schema: { $schema: _, ...schema } }) => [
      `/api/call/${name}`,
      {
        post: {
          operationId: name.replace('.', '_'),
          tags: [name.split('.')[0]],
          summary,
          description: effects[effect],
          requestBody: { required: true, content: { 'application/json': { schema } } },
          responses: {
            200: {
              description: 'The answer, or null when there is nothing to say',
              content: { 'application/json': { schema: {} } },
            },
            400: errorOf('It did not work, often because something about the input is wrong'),
            401: errorOf('The key is missing or no longer works'),
            default: errorOf('It did not work'),
          },
        },
      },
    ]),
  ),
  components: {
    securitySchemes: {
      key: {
        type: 'http',
        scheme: 'bearer',
        description: 'Create one under Settings, Devices and account',
      },
    },
    schemas: {
      Error: {
        type: 'object',
        properties: { error: { type: 'string', description: 'In words for a person' } },
        required: ['error'],
      },
    },
  },
})

/** All files in schemas/ by their names. */
export const schemas = (): Record<string, object> => ({
  'export.schema.json': exportSchema('export.schema.json'),
  'plugin.schema.json': pluginSchema('plugin.schema.json'),
  'webhook.schema.json': webhookSchema('webhook.schema.json'),
  'openapi.json': openApi(),
})
