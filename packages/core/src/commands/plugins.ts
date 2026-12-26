import { z } from 'zod'
import { webAddress } from '../address.ts'
import { type Command, type Context, command, readInput, UserError } from '../context.ts'
import builtIn from '../extras.json' with { type: 'json' }
import { readTold, rememberRemoved, type Told, tellExtras } from '../extras.ts'
import { completeUrl } from '../feed/discover.ts'
import { runForOthers } from '../mail/privacy.ts'
import {
  installedSchema,
  type Manifest,
  manifestSchema,
  memoryKey,
  type Plugin,
  pluginsKey,
} from '../plugins.ts'
import { lookKey, readValue, saveValue, settingsHere } from '../settings.ts'
import { inTurn } from '../turns.ts'

export type Registry = Record<string, Command>

/** Plugins run in a closed frame and reach the app only through commands. These are the ones they may ask for. */
export const mayUse = (name: string, { access, effect }: Command) =>
  !access &&
  effect !== 'danger' &&
  name !== 'settings.update' &&
  !name.startsWith('sync.') &&
  !name.startsWith('chat.')

/** The installed plugins. Their commands are checked again, because what they may use can change between versions. */
export async function installedPlugins(
  { db, userId }: Context,
  registry: Registry,
): Promise<Plugin[]> {
  const list = (await readValue<unknown[]>(db, userId, pluginsKey)) ?? []
  return list.flatMap((entry) => {
    const { success, data } = installedSchema.safeParse(entry)
    if (!success) return []
    const commands = data.commands.filter((name) => {
      const target = registry[name]
      return target && mayUse(name, target)
    })
    return [{ ...data, commands }]
  })
}

const forget = ({ db, userId }: Context, id: string) =>
  db.run('DELETE FROM settings WHERE user_id = ? AND key = ?', [userId, memoryKey(id)])

/** A theme that goes cannot stay chosen. The one it was made from takes its place. */
async function leaveTheme(context: Context, plugins: Plugin[], id: string): Promise<void> {
  const base = plugins.find((plugin) => plugin.id === id)?.theme?.base
  if (!base) return
  // A device with a look of its own does not show the one that all share, and the others may still have the theme.
  const isShown = context.host.kind === 'server' || !(await settingsHere(context)).ownLook
  if (isShown && (await readValue(context.db, context.userId, 'theme')) === id)
    await saveValue(context, 'theme', base)
  await context.db.run(
    `UPDATE settings SET value = json_set(value, '$.theme', ?) WHERE user_id = ? AND key LIKE '${lookKey}%'
      AND value ->> '$.theme' = ?`,
    [base, context.userId, id],
  )
}

/** What the code gets without asking for any command. */
const readsFrom = ({ hooks }: Pick<Manifest, 'hooks'>): string[] => [
  ...(hooks.articlePanel ? ['Read every article you open'] : []),
  ...(hooks.articleActions.length > 0 ? ['Read an article when you choose it in its menu'] : []),
  ...(hooks.newArticles
    ? ['Read title and beginning of every article that arrives while the app is open']
    : []),
]

/** What a plugin may do and whom it may ask, in the words that a person reads. */
const canDo = (manifest: Pick<Manifest, 'hooks' | 'commands'>, registry: Registry) => [
  ...readsFrom(manifest),
  ...manifest.commands.map((name) => registry[name]?.summary ?? name),
]
const reachOf = (manifest: Omit<Manifest, 'main' | 'code'>, registry: Registry) => [
  ...canDo(manifest, registry),
  ...manifest.hosts,
  ...manifest.settings.filter(({ kind }) => kind === 'address').map(({ label }) => label),
]
/** What the next version wants beyond what the person has allowed. */
function moreThan(old: Plugin, next: Omit<Manifest, 'main' | 'code'>, registry: Registry) {
  const allowed = reachOf(old, registry)
  return reachOf(next, registry).filter((line) => !allowed.includes(line))
}

/** The commands that the app itself uses to tell the code about articles. */
const usedFor = ({ hooks }: Pick<Manifest, 'hooks'>): string[] => [
  ...(hooks.articlePanel || hooks.articleActions.length > 0
    ? ['articles.get', 'markdown.get']
    : []),
  ...(hooks.newArticles ? ['articles.list'] : []),
]

const origin = z.object({
  url: z.string().trim().max(2000).optional().describe('Address of the manifest'),
  source: z
    .string()
    .max(1_000_000)
    .optional()
    .describe('The manifest itself, from a file or as the preview returned it'),
  isOurs: z.boolean().default(false).describe('It comes with this version of Flugpost'),
})
type Origin = z.infer<typeof origin>

/** Marks the plugins that come with the app. */
export const ours = 'flugpost'
const sourceOf = ({ url, isOurs }: Origin) => url ?? (isOurs ? ours : null)
/** The version that this app brings along. */
const ourVersion = (id: string) => builtIn.plugins.find((plugin) => plugin.id === id)?.version

/** What the other devices have and what also works here. Of two with the same id, the one that is easier to install. */
async function offers(context: Context, plugins: Plugin[], registry: Registry): Promise<Told[]> {
  const effort = ({ source }: Told) => (source === ours ? 0 : source ? 1 : 2)
  const works = ({ id, source, commands }: Told) =>
    (source !== ours || ourVersion(id)) &&
    commands.every((name) => registry[name] && mayUse(name, registry[name]))
  const list = (await readTold(context, plugins)).filter(works)
  list.sort((a, b) => effort(a) - effort(b))
  return list.filter(({ id }, index) => list.findIndex((other) => other.id === id) === index)
}

async function load(context: Context, { url, source }: Origin, registry: Registry) {
  // What the person looked at is what gets installed, even if the website has something else by now.
  const address = source === undefined && url ? completeUrl(url) : undefined
  const manifest = readManifest(
    address ? await textAt(context, address, 'There is no plugin at this address.') : source,
  )
  if (manifest.main && address)
    manifest.code = await textAt(
      context,
      new URL(manifest.main, address).href,
      'The code of this plugin could not be loaded.',
    )
  else if (manifest.main && !manifest.code)
    throw new UserError(
      `This plugin keeps its code in a second file. Choose ${manifest.main} together with this one.`,
    )
  for (const name of manifest.commands) {
    const target = registry[name]
    if (!target)
      throw new UserError(
        `This plugin asks for "${name}", which this version of Flugpost does not have.`,
      )
    if (!mayUse(name, target))
      throw new UserError(`This plugin asks for "${name}", which plugins may not use.`)
  }
  return manifest
}

async function preview(context: Context, input: Origin, registry: Registry, plugins: Plugin[]) {
  const whole = await load(context, input, registry)
  const { code, main: _, ...manifest } = whole
  const same = plugins.find(({ id }) => id === manifest.id)
  const old = same && isUpdate(same, manifest, sourceOf(input), registry) ? same : undefined
  return {
    ...manifest,
    /** To be installed exactly like this. */
    source: JSON.stringify(whole),
    size: code.length,
    /** Another plugin with the same id, which goes with its settings. */
    replaces: old ? undefined : same?.name,
    /** Only of an update: which of the lines, hosts and services were not there before. */
    more: old && moreThan(old, manifest, registry),
    reachesAnywhere: manifest.commands.some((name) => registry[name]?.opens),
    can: canDo(manifest, registry),
  }
}

async function textAt({ http }: Context, address: string, problem: string): Promise<string> {
  const response = await http(address)
  if (!response.ok) throw new UserError(problem)
  return response.text
}

function readManifest(text = ''): Manifest {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new UserError('This is not a Flugpost plugin.')
  }
  const parsed = manifestSchema.safeParse(data)
  if (parsed.success) return parsed.data
  const [issue] = parsed.error.issues
  throw new UserError(`This plugin has a mistake: ${issue?.path.join('.')}: ${issue?.message}`)
}

/**
 * Anyone can give a plugin the id of another one. Only a newer version of the same plugin gets the keys that a person
 * entered and what it kept. A file says nothing about where it comes from, so it must not reach more than the old one.
 */
function isUpdate(
  old: Plugin,
  next: Pick<Manifest, 'hosts' | 'commands' | 'settings'>,
  source: string | null,
  registry: Registry,
): boolean {
  if (old.source !== source) return false
  return (
    source !== null ||
    (next.hosts.every((host) => old.hosts.includes(host)) &&
      !next.commands.some((name) => registry[name]?.opens && !old.commands.includes(name)))
  )
}

/** The hosts of the person's own services, from the settings they filled in. */
const ownHosts = ({ settings, values }: Plugin) =>
  settings
    .filter(({ kind }) => kind === 'address')
    .flatMap(({ id }) => {
      const parsed = webAddress.safeParse(values[id])
      return parsed.success ? [new URL(parsed.data).host] : []
    })

const request = z.object({
  id: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH']).default('GET'),
  headers: z.record(z.string().max(80), z.string().max(4000)).default({}),
  body: z.string().max(1_000_000).optional(),
})

/** Loads something from the hosts that a plugin named and from the person's own services, and from nowhere else. */
async function fetchFor(
  { http }: Context,
  plugins: Plugin[],
  { id, url, ...options }: z.infer<typeof request>,
) {
  const plugin = plugins.find((entry) => entry.id === id && entry.enabled)
  const own = plugin ? ownHosts(plugin) : []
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
  const { host } = new URL(url)
  const response = await http(url, {
    ...options,
    own: own.includes(host),
    maxBytes: 12_000_000,
  }).catch((error) => {
    if (error instanceof UserError) throw error
    throw new UserError(`${host} could not be reached.`, 503)
  })
  // A redirect must not bring back something from a host the person never saw.
  check(response.url)
  return { ok: response.ok, status: response.status, text: response.text }
}

async function callFor(
  context: Context,
  plugins: Plugin[],
  registry: Registry,
  { id, name, input }: { id: string; name: string; input?: unknown },
): Promise<unknown> {
  const plugin = plugins.find((entry) => entry.id === id && entry.enabled)
  const target = registry[name]
  if (!target || !plugin || ![...plugin.commands, ...usedFor(plugin)].includes(name))
    throw new UserError(`This plugin may not use ${name}.`)
  return runForOthers(context, target, readInput(target, input))
}

/** Puts a plugin into the list. A newer version keeps its place, its switch and what the person has set. */
async function install(
  context: Context,
  list: Plugin[],
  { main: _, ...manifest }: Manifest,
  source: string | null,
  registry: Registry,
): Promise<Plugin[]> {
  const { id } = manifest
  const same = list.find((plugin) => plugin.id === id)
  const old = same && isUpdate(same, manifest, source, registry) ? same : undefined
  if (same && !old) await forget(context, id)
  await rememberRemoved(context, id, false)
  const next = {
    ...manifest,
    source,
    enabled: old?.enabled ?? true,
    values: old?.values ?? {},
    installedAt: context.now(),
  }
  return same ? list.map((plugin) => (plugin === same ? next : plugin)) : [...list, next]
}

type Read = (context: Context) => Promise<Plugin[]>

/** What the code of a plugin needs while it runs. */
const runningCommandsOf = (registry: () => Registry, read: Read) => ({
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
      await saveValue(context, memoryKey(id), value)
    },
  }),
  'plugins.call': command({
    summary: 'Run a command for an installed plugin, which gets no private emails',
    effect: 'write',
    access: 'person',
    input: z.object({ id: z.string(), name: z.string(), input: z.unknown() }),
    run: async (context, input) => callFor(context, await read(context), registry(), input),
  }),
  'plugins.fetch': command({
    summary: 'Load something from a host that an installed plugin named',
    effect: 'write',
    access: 'person',
    input: request,
    run: async (context, input) => fetchFor(context, await read(context), input),
  }),
})

/** Plugins use the full list of commands, which contains these here. The engine passes it in. */
export const pluginCommandsOf = (registry: () => Registry) => {
  const read: Read = (context) => installedPlugins(context, registry())
  /** The plugins are one value, and one tap can leave a text and press a switch. */
  const change = (context: Context, next: (list: Plugin[]) => Promise<Plugin[]>) =>
    inTurn(context, pluginsKey, async () => {
      const before = await read(context)
      const after = await next(before)
      if (after === before) return
      await saveValue(context, pluginsKey, after)
      await tellExtras(context, after)
      context.changed('settings')
    })
  const changeOne = (context: Context, id: string, next: (plugin: Plugin) => Plugin) =>
    change(context, async (list) =>
      list.map((plugin) => (plugin.id === id ? next(plugin) : plugin)),
    )
  return {
    ...runningCommandsOf(registry, read),
    'plugins.list': command({
      summary: 'List the installed plugins and themes',
      effect: 'read',
      access: 'person',
      input: z.object({}),
      run: async (context) =>
        (await read(context)).map((plugin) => ({
          ...plugin,
          /** The app brings another version along. It is installed by itself, see plugins.renew. */
          isOld:
            plugin.source === ours && (ourVersion(plugin.id) ?? plugin.version) !== plugin.version,
        })),
    }),
    'plugins.offers': command({
      summary:
        'List the plugins and themes that other devices of the person have and this one lacks',
      effect: 'read',
      access: 'person',
      input: z.object({}),
      run: async (context) => offers(context, await read(context), registry()),
    }),
    'plugins.preview': command({
      summary: 'Read a plugin without installing it, to show what it may do',
      effect: 'read',
      access: 'person',
      input: origin,
      run: async (context, input) => preview(context, input, registry(), await read(context)),
    }),
    'plugins.install': command({
      summary: 'Install or update a plugin',
      effect: 'write',
      access: 'person',
      input: origin,
      async run(context, input) {
        const manifest = await load(context, input, registry())
        await change(context, (list) =>
          install(context, list, manifest, sourceOf(input), registry()),
        )
        return { id: manifest.id }
      },
    }),
    'plugins.renew': command({
      summary:
        'Update an installed plugin that comes with the app, unless the new version wants more than the person has allowed',
      effect: 'write',
      access: 'person',
      input: origin.pick({ source: true }),
      async run(context, { source }) {
        const manifest = await load(context, { source, isOurs: true }, registry())
        const { id, version } = manifest
        let isWaiting = false
        await change(context, async (list) => {
          const old = list.find((plugin) => plugin.id === id && plugin.source === ours)
          // The window may also have loaded another version than the one of this engine, or the person was faster.
          if (!old || old.version === version || version !== ourVersion(id)) return list
          isWaiting = moreThan(old, manifest, registry()).length > 0
          return isWaiting ? list : install(context, list, manifest, ours, registry())
        })
        return { isWaiting }
      },
    }),
    'plugins.enable': command({
      summary: 'Switch a plugin on or off',
      effect: 'write',
      access: 'person',
      input: z.object({ id: z.string(), enabled: z.boolean() }),
      async run(context, { id, enabled }) {
        if (!enabled) await leaveTheme(context, await read(context), id)
        await changeOne(context, id, (plugin) => ({ ...plugin, enabled }))
      },
    }),
    'plugins.configure': command({
      summary: 'Change the settings of a plugin',
      effect: 'write',
      access: 'person',
      input: z.object({ id: z.string(), values: installedSchema.shape.values }),
      run: (context, { id, values }) =>
        changeOne(context, id, (plugin) => ({
          ...plugin,
          values: { ...plugin.values, ...values },
        })),
    }),
    'plugins.remove': command({
      summary: 'Remove a plugin',
      effect: 'danger',
      access: 'person',
      input: z.object({ id: z.string() }),
      async run(context, { id }) {
        await leaveTheme(context, await read(context), id)
        await change(context, async (list) => {
          await rememberRemoved(context, id, true)
          return list.filter((plugin) => plugin.id !== id)
        })
        await forget(context, id)
      },
    }),
  }
}
