import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Plugin } from '@flugpost/core'
import { leadTo } from '../app/router.ts'

/** The plugins that are on. What runs them is in host.tsx, which nobody needs at the start. */
export function usePlugins(): Plugin[] {
  const { data } = useData('plugins.list')
  return data?.filter(({ enabled }) => enabled) ?? []
}

/** For a message about a plugin: leads to where it can be updated and switched off. */
export const showPlugins = () => ({
  label: t('Show'),
  run: () => leadTo({ view: 'settings', id: 'plugins' }),
})
