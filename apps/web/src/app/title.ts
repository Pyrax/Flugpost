import { useClient } from '@flugpost/app/data'
import { followChanges } from '@flugpost/app/pace'
import { store } from '@flugpost/app/store'
import { useEffect } from 'react'
import { platform } from './platform.ts'

/** How many unread articles have come since the person last saw this tab. */
const unseen = store(0)

/** Names the browser tab after what it shows. */
export function usePageTitle(title: string | undefined) {
  const count = unseen.use()
  useEffect(() => {
    if (!title) return
    document.title = `${count > 0 ? `(${count}) ` : ''}${title} · Flugpost`
    return () => {
      document.title = 'Flugpost'
    }
  }, [title, count])
}

/** Counts what comes while another tab is in front. Whoever comes back sees it on the page. */
export function useUnseen() {
  const client = useClient()
  const count = unseen.use()
  // The icon of an installed page. It keeps its number also after the end, so every start takes it away.
  useEffect(() => void navigator.setAppBadge?.(count).catch(() => {}), [count])
  useEffect(() => {
    if (platform().kind !== 'web' && platform().kind !== 'browser') return
    let left = Date.now()
    const onChange = () => {
      left = Date.now()
      unseen.set(0)
    }
    document.addEventListener('visibilitychange', onChange)
    const stop = followChanges(client, (topics) => {
      if (!document.hidden || !topics.has('articles')) return
      void client.call('articles.list', { view: 'unread', arrivedSince: left, limit: 99 }).then(
        ({ articles }) => document.hidden && unseen.set(articles.length),
        () => {},
      )
    })
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      stop()
    }
  }, [client])
}
