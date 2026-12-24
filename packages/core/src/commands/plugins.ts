import { z } from 'zod'
import { webAddress } from '../address.ts'
import { type Command, type Context, command, UserError } from '../context.ts'
import { completeUrl } from '../feed/discover.ts'
import {
  installedSchema,
  type Manifest,
  manifestSchema,
  memoryKey,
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
  source: z
    .string()
    .max(1_000_000)
    .optional()
    .describe('The manifest itself, from a file or as the preview returned it'),
})

/** The hosts of the person's own services, from the settings they filled in. */
const ownHosts = ({ settings, values }: Plugin) =>
  settings
    .filter(({ kind }) => kind === 'address')
    .flatMap(({ id }) => {
      const parsed = webAddress.safeParse(values[id])
      return parsed.success ? [new URL(parsed.data).host] : []
    })

/** With these, code can open any address, and an address can carry away what the code has read. */
const reachesAnywhere = ['feeds.add', 'feeds.find']

export const pluginCommandsOf = (registry: () => Record<string, Command>) => {
  async function load(
    context: Context,
    { url, source }: z.infer<typeof origin>,
  ): Promise<Manifest> {
    // What the person looked at is what gets installed, even if the website has something else by now.
    const address = source === undefined && url ? completeUrl(url) : undefined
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
    if (manifest.main && !address && !manifest.code)
      throw new UserError(
        `This plugin keeps its code in a second file, ${manifest.main}. Install it from its address instead.`,
      )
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
        const whole = await load(context, input)
        const { code, main: _, ...manifest } = whole
        return {
          ...manifest,
          /** To be installed exactly like this. */
          source: JSON.stringify(whole),
          size: code.length,
          reachesAnywhere: manifest.commands.some((name) => reachesAnywhere.includes(name)),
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
        const list = await read(context)
        const old = list.find(({ id }) => id === manifest.id)
        await write(context, [
          ...list.filter(({ id }) => id !== manifest.id),
          {
            ...manifest,
            source: input.url ?? null,
            enabled: true,
            values: old?.values ?? {},
            installedAt: context.now(),
          },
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
    'plugins.configure': command({
      summary: 'Change the settings of a plugin',
      effect: 'write',
      access: 'person',
      input: z.object({ id: z.string(), values: installedSchema.shape.values }),
      async run(context, { id, values }) {
        await write(
          context,
          (await read(context)).map((plugin) =>
            plugin.id === id ? { ...plugin, values: { ...plugin.values, ...values } } : plugin,
          ),
        )
      },
    }),
    'plugins.memory': command({
      summary: 'Read what a plugin kept',
      effect: 'read',
      access: 'person',
      input: z.object({ id: z.string() }),
      run: async ({ db, userId }, { id }) =>
        (await readValue<unknown>(db, userId, memoryKey(id))) ?? null,
    }),
    'plugins.keep': command({
      summary: 'Keep something for a plugin until its next start',
      effect: 'write',
      access: 'person',
      input: z.object({ id: z.string(), value: z.json() }),
      async run(context, { id, value }) {
        if (!(await read(context)).some((plugin) => plugin.id === id)) return
        if (JSON.stringify(value).length > 1_000_000)
          throw new UserError('A plugin cannot keep more than one megabyte.')
        const { sql, params } = writeValue(context.userId, memoryKey(id), value, context.now())
        await context.db.run(sql, params)
      },
    }),
    'plugins.fetch': command({
      summary: 'Load something from a host that an installed plugin named',
      effect: 'write',
      access: 'person',
      input: z.object({
        id: z.string(),
        url: z.url({ protocol: /^https?$/ }),
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH']).default('GET'),
        headers: z.record(z.string().max(80), z.string().max(4000)).default({}),
        body: z.string().max(1_000_000).optional(),
      }),
      async run(context, { id, url, ...options }) {
        const plugin = (await read(context)).find((entry) => entry.id === id && entry.enabled)
        const own = plugin ? ownHosts(plugin) : []
        const isOwn = own.includes(new URL(url).host)
        const check = (address: string) => {
          const { host, hostname, protocol } = new URL(address)
          const isNamed =
            protocol === 'https:' &&
            plugin?.hosts.some((name) =>
              name.startsWith('*.') ? hostname.endsWith(name.slice(1)) : hostname === name,
            )
          if (!isNamed && !own.includes(host))
            throw new UserError(`This plugin may not contact ${hostname}.`)
        }
        check(url)
        const response = await context.http(url, { ...options, own: isOwn, maxBytes: 12_000_000 })
        // A redirect must not bring back something from a host the person never saw.
        check(response.url)
        return { ok: response.ok, status: response.status, text: response.text }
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
        await context.db.run('DELETE FROM settings WHERE user_id = ? AND key = ?', [
          context.userId,
          memoryKey(id),
        ])
      },
    }),
  }
}
