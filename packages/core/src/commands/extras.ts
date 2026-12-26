import { z } from 'zod'
import { type Context, command, UserError } from '../context.ts'
import builtIn from '../extras.json' with { type: 'json' }
import type { Manifest, Plugin } from '../plugins.ts'
import { readSettings } from '../settings.ts'
import { installedPlugins, ours, type Registry } from './plugins.ts'

/** What someone wants to know of a plugin before they add it. */
export const aboutPlugin = ({
  id,
  name,
  description,
  hooks,
  hosts,
  settings,
  commands,
}: Omit<Manifest, 'main' | 'code'>) => ({
  id,
  name,
  about: description,
  shows:
    [
      hooks.page && 'on a page of its own',
      hooks.articlePanel && 'below articles',
      hooks.articleActions.length > 0 && 'in the menu of an article',
    ]
      .filter(Boolean)
      .join(', ') || (hooks.newArticles ? 'in the background' : 'as a theme'),
  readsAllArticles: commands.includes('articles.list') || undefined,
  /** The services that it contacts, some of them only once the person has entered an address. */
  contacts:
    [...hosts, ...settings.flatMap(({ kind, label }) => (kind === 'address' ? label : []))].join(
      ', ',
    ) || undefined,
})

const stateOf = (plugin?: Plugin) => ({
  installed: !plugin ? 'no' : plugin.enabled ? 'yes' : 'yes, but switched off',
  page: plugin?.enabled && plugin.hooks.page ? `plugin/${plugin.id}` : undefined,
})

/** With an unknown name, the look would fall back to the first one without a word. */
export async function assertTheme(context: Context, id: string): Promise<void> {
  if ([...builtIn.themes, ...builtIn.colors].some((theme) => theme.id === id)) return
  const plugins = await installedPlugins(context, {})
  if (!plugins.some((plugin) => plugin.id === id && plugin.theme && plugin.enabled))
    throw new UserError('No theme here has this id. Look it up in the list of themes and plugins.')
}

/** The own values of a plugin can hold keys and its code is long, so an AI gets this and not the plugins themselves. */
export const extraCommandsOf = (registry: () => Registry) => ({
  'extras.list': command({
    summary:
      'List all themes and plugins: what each one is for, where it shows up, which are installed and which theme is on',
    effect: 'read',
    input: z.object({}),
    async run(context) {
      const [{ theme }, plugins] = await Promise.all([
        readSettings(context.db, context.userId),
        installedPlugins(context, registry()),
      ])
      const isApp = context.host.kind === 'desktop' || context.host.kind === 'phone'
      const fromUs = new Map(
        plugins.filter(({ source }) => source === ours).map((plugin) => [plugin.id, plugin]),
      )
      const others = plugins.filter(
        ({ id, source }) => source !== ours || !builtIn.plugins.some((plugin) => plugin.id === id),
      )
      const ownThemes = (hasPicture: boolean) =>
        plugins
          .filter(({ enabled, theme }) => enabled && theme?.picture === hasPicture)
          .map(({ id, name, description }) => ({ id, name, about: description }))
      return {
        theme,
        themes: [
          ...builtIn.themes.map(({ onDemand, ...theme }) => ({
            ...theme,
            pictures:
              isApp && onDemand
                ? 'downloaded from the website of Flugpost once it is chosen'
                : undefined,
          })),
          ...ownThemes(true),
        ],
        themesWithoutPicture: [...builtIn.colors, ...ownThemes(false)],
        plugins: builtIn.plugins.map(({ version: _, ...plugin }) => ({
          ...plugin,
          ...stateOf(fromUs.get(plugin.id)),
        })),
        pluginsFromElsewhere: others.map((plugin) => ({
          ...aboutPlugin(plugin),
          ...stateOf(plugin),
        })),
      }
    },
  }),
})
