import { useEffect } from 'react'

/** Names the browser tab after what it shows. */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return
    document.title = `${title} · Flugpost`
    return () => {
      document.title = 'Flugpost'
    }
  }, [title])
}
