import { z } from 'zod'
import { type Command, type Context, command, UserError } from '../context.ts'
import { completeUrl } from '../feed/discover.ts'
import {
  installedSchema,
  type Manifest,
  manifestSchema,
  type Plugin,
  pluginsKey,
} from '../plugins.ts'
import { readValue, writeValue } from '../settings.ts'

/** Plugins run in a closed frame and reach the app only through commands. These are the ones they may ask for. */
export const mayPluginsUse = (name: string, { access, effect }: Command) =>
  !access &&
  effect !== 'danger' &&
  name !== 'settings.update' &&
  !name.startsWith('sync.') &&
  !name.startsWith('chat.')

async function write(context: Context, list: Plugin[]): Promise<void> {
  const { sql, params } = writeValue(context.userId, pluginsKey, list, context.now())
  await context.db.run(sql, params)
  context.changed('settings')
}

const origin = z.object({
  url: z.string().trim().max(2000).optional().describe('Address of the manifest'),
  source: z.string().max(500_000).optional().describe('The manifest itself, from a file'),
})

export const pluginCommandsOf = (registry: () => Record<string, Command>) => {
  async function load(
    context: Context,
    { url, source }: z.infer<typeof origin>,
  ): Promise<Manifest> {
    const address = url && completeUrl(url)
    let text = source
    if (address) {
      const response = await context.http(address)
      if (!response.ok) throw new UserError('There is no plugin at this address.')
      text = response.text
    }
    let data: unknown
    try {
      data = JSON.parse(text ?? '')
    } catch {
      throw new UserError('This is not a Flugpost plugin.')
    }
    const parsed = manifestSchema.safeParse(data)
    if (!parsed.success) {
      const [issue] = parsed.error.issues
      throw new UserError(`This plugin has a mistake: ${issue?.path.join('.')}: ${issue?.message}`)
    }
    const manifest = parsed.data
    if (manifest.main && address) {
      const code = await context.http(new URL(manifest.main, address).href)
      if (!code.ok) throw new UserError('The code of this plugin could not be loaded.')
      manifest.code = code.text
    }
    for (const name of manifest.commands) {
      const target = registry()[name]
      if (!target)
        throw new UserError(
          `This plugin asks for "${name}", which this version of Flugpost does not have.`,
        )
      if (!mayPluginsUse(name, target))
        throw new UserError(`This plugin asks for "${name}", which plugins may not use.`)
    }
    return manifest
  }

  async function read(context: Context): Promise<Plugin[]> {
    const list = (await readValue<unknown[]>(context.db, context.userId, pluginsKey)) ?? []
    return list.flatMap((entry) => {
      const parsed = installedSchema.safeParse(entry)
      if (!parsed.success) return []
      // Checked again, because what plugins may use can change between versions.
      const commands = parsed.data.commands.filter((name) => {
        const target = registry()[name]
        return target && mayPluginsUse(name, target)
      })
      return [{ ...parsed.data, commands }]
    })
  }

  return {
    'plugins.list': command({
      summary: 'List the installed plugins and themes',
      effect: 'read',
      access: 'person',
      input: z.object({}),
      run: (context) => read(context),
    }),
    'plugins.preview': command({
      summary: 'Read a plugin without installing it, to show what it may do',
      effect: 'read',
      access: 'person',
      input: origin,
      async run(context, input) {
        const { code, main: _, ...manifest } = await load(context, input)
        return {
          ...manifest,
          size: code.length,
          can: manifest.commands.map((name) => registry()[name]?.summary ?? name),
        }
      },
    }),
    'plugins.install': command({
      summary: 'Install or update a plugin',
      effect: 'write',
      access: 'person',
      input: origin,
      async run(context, input) {
        const { main: _, ...manifest } = await load(context, input)
        const others = (await read(context)).filter(({ id }) => id !== manifest.id)
        await write(context, [
          ...others,
          { ...manifest, source: input.url ?? null, enabled: true, installedAt: context.now() },
        ])
        return { id: manifest.id }
      },
    }),
    'plugins.enable': command({
      summary: 'Switch a plugin on or off',
      effect: 'write',
      access: 'person',
      input: z.object({ id: z.string(), enabled: z.boolean() }),
      async run(context, { id, enabled }) {
        await write(
          context,
          (await read(context)).map((plugin) =>
            plugin.id === id ? { ...plugin, enabled } : plugin,
          ),
        )
      },
    }),
    'plugins.remove': command({
      summary: 'Remove a plugin',
      effect: 'danger',
      access: 'person',
      input: z.object({ id: z.string() }),
      async run(context, { id }) {
        await write(
          context,
          (await read(context)).filter((plugin) => plugin.id !== id),
        )
      },
    }),
  }
}
