import { useClient, useData } from '@flugpost/app/data'
import { stuck } from '@flugpost/app/turns'
import { useEffect, useRef } from 'react'
import { usePlugins } from './enabled.ts'

/** Each one is tried once, because one that waits for the person stays old. */
const tried = new Set<string>()

/** Plugins that come with the app get the version that it has now. */
export function useNewVersions(): void {
  const client = useClient()
  const { data } = useData('plugins.list')
  useEffect(() => {
    const old = data?.filter(({ id, isOld }) => isOld && !tried.has(id)) ?? []
    if (old.length === 0) return
    for (const { id } of old) tried.add(id)
    void import('./ours.ts').then(({ renew }) => renew(client, old)).catch(() => {})
  }, [client, data])
}

/** What got stuck would do it again each time, so it is switched off. */
export function useStuck(): void {
  const client = useClient()
  const { data } = useData('plugins.list')
  const stopped = stuck.use()
  useEffect(() => {
    const plugin = stopped && data?.find(({ id }) => id === stopped.id)
    if (!plugin) return
    if (!plugin.enabled) return stuck.set(null)
    // Another window has this long to say that it goes on.
    const timer = setTimeout(
      () =>
        void import('./host.tsx')
          .then(({ switchOff }) => switchOff(client, plugin, stopped.place))
          .catch(() => {}),
      1000,
    )
    return () => clearTimeout(timer)
  }, [client, data, stopped])
}

/** Tells plugins that asked for it about articles that have arrived while the app is open. */
export function useNewArticleHooks(): void {
  const client = useClient()
  const plugins = usePlugins().filter(({ hooks }) => hooks.newArticles)
  const list = useRef(plugins)
  list.current = plugins
  const active = plugins.length > 0
  useEffect(() => {
    if (!active) return
    let since = Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      timer = undefined
      const [first] = list.current
      if (!first) return
      const { callFor, runHidden } = await import('./host.tsx')
      const { articles, loadedAt } = await callFor(client, first)('articles.list', {
        arrivedSince: since,
        // A feed that was just added brings its whole past along.
        since: since - 2 * 86_400_000,
        limit: 50,
      })
      since = loadedAt
      if (articles.length === 0) return
      for (const plugin of list.current) void runHidden(client, plugin, 'background', { articles })
    }
    const stop = client.subscribe((event) => {
      if (event.type === 'changed' && event.topics.includes('articles') && !event.userId)
        timer ??= setTimeout(() => void run().catch(() => {}), 5000)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [client, active])
}
