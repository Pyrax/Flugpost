import { patchArticles, queries, useClient } from '@flugpost/app/data'
import type { Article } from '@flugpost/core'
import { useEffect } from 'react'

/** Whoever only passes an article on the way to the next one has not read it. */
const glance = 3

/** Remembers that an article was opened, and for how long. */
export function useTracking(id: string) {
  const client = useClient()
  useEffect(() => {
    let since = performance.now()
    let seconds = 0
    // Someone who walked away did not read for hours.
    let left = 1200
    let isOpened = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const send = () => {
      const now = performance.now()
      seconds += (now - since) / 1000
      since = now
      const read = Math.min(seconds, left)
      if (read < (isOpened ? 1 : glance)) return
      const shown = queries.getQueryData<Article>(['articles.get', { id }])
      const textAt = shown?.textAt
      // Another device may have a newer text than the one that was read here.
      const isNewest = (shown?.editedAt ?? 0) <= (textAt ?? 0)
      // An edit can also come while the article is open.
      if (isNewest && (!isOpened || shown?.editedSinceRead))
        patchArticles([id], { editedSinceRead: false })
      isOpened = true
      seconds = 0
      left -= read
      void client.call('articles.track', { id, seconds: read, textAt }).catch(() => {})
    }
    // It counts at once and not only at the end, because a page may be gone before it can tell.
    const wait = () => {
      since = performance.now()
      if (!isOpened) timer = setTimeout(send, (glance - seconds) * 1000 + 50)
    }
    const stop = () => {
      clearTimeout(timer)
      send()
    }
    const onChange = () => (document.hidden ? stop() : wait())
    if (!document.hidden) wait()
    document.addEventListener('visibilitychange', onChange)
    return () => {
      document.removeEventListener('visibilitychange', onChange)
      if (!document.hidden) stop()
    }
  }, [client, id])
}
