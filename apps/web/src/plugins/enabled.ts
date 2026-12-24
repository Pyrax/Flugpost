import { useData } from '@flugpost/app/data'
import type { Plugin } from '@flugpost/core'

/** The plugins that are on. What runs them is in host.tsx, which nobody needs at the start. */
export function usePlugins(): Plugin[] {
  const { data } = useData('plugins.list')
  return data?.filter(({ enabled }) => enabled) ?? []
}
