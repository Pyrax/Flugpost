import { t } from '@flugpost/app/language'
import { isFirst } from '@flugpost/app/plugins'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import type { Client, Manifest, Plugin } from '@flugpost/core'
import { showPlugins } from './enabled.ts'

/** The folder with the plugins that come with the app. They are also the examples for writing one. */
const folder = './plugins/'

/** Asks for each file anew. Otherwise a browser could put an old script next to a new manifest. */
export async function readOurs(file: string): Promise<string> {
  const response = await fetch(folder + file, { cache: 'no-cache' })
  if (!response.ok) throw new Error(file)
  return response.text()
}

type Card = Pick<Manifest, 'id' | 'name' | 'main'>

/** One of them as a whole, to be installed. */
export const wholeOf = async ({ main, ...card }: Card): Promise<string> =>
  JSON.stringify({ ...card, code: main && (await readOurs(main)) })

/** Whose new version wants to do more than the person has allowed. */
export const waiting = store<string[]>([])

/** Installed ones follow the version of the app. One that wants to do more than before waits for the person. */
export async function renew(client: Client, plugins: Pick<Plugin, 'id' | 'name'>[]): Promise<void> {
  for (const { id, name } of plugins)
    try {
      const card = JSON.parse(await readOurs(`${id}.json`)) as Manifest
      const { isWaiting } = await client.call('plugins.renew', { source: await wholeOf(card) })
      if (!isWaiting) continue
      waiting.set((ids) => [...ids, id])
      if (isFirst(`${id} ${card.version}`))
        toast(t('The new version of {name} wants to do more than before.', { name }), {
          action: showPlugins(),
        })
    } catch {
      // The old one goes on, and the next start tries it again.
    }
}
