import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { stuck } from '@flugpost/app/turns'
import type { Plugin } from '@flugpost/core'
import { leadTo } from '../app/router.ts'

// Another window goes on, so it was only at work there.
addEventListener('storage', ({ key }) => key === 'flugpost:plugin-busy' && stuck.set(null))

/** The plugins that are on. What runs them is in host.tsx, which nobody needs at the start. */
export function usePlugins(): Plugin[] {
  const { data } = useData('plugins.list')
  const stopped = stuck.use()
  return data?.filter(({ id, enabled }) => enabled && id !== stopped?.id) ?? []
}

/** For a message about a plugin: leads to where it can be updated and switched off. */
export const showPlugins = () => ({
  label: t('Show'),
  run: () => leadTo({ view: 'settings', id: 'plugins' }),
})
