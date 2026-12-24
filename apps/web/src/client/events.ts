import type { EngineEvent } from '@flugpost/core'

/** What the engine tells, and how the connection to it is. "refused" means that nobody is signed in any more. */
export type News = EngineEvent | 'open' | 'broken' | 'refused'

/** Hears from a server for as long as someone is signed in. Returns a function that ends it. */
export function listenTo(base: string, tell: (news: News) => void): () => void {
  let source: EventSource | undefined
  let isOver = false
  const listen = () => {
    if (isOver) return
    const now = new EventSource(`${base}/events`)
    source = now
    now.onopen = () => tell('open')
    now.onmessage = ({ data }) => tell(JSON.parse(data))
    now.onerror = () => {
      tell('broken')
      // The browser tries again on its own, unless the server refused. Then this window was signed out elsewhere.
      if (now.readyState !== EventSource.CLOSED) return
      setTimeout(async () => {
        const isRefused = await fetch(`${base}/door`)
          .then((response) => response.json())
          .then(
            ({ signedIn }) => !signedIn,
            () => false,
          )
        if (isRefused) tell('refused')
        else listen()
      }, 3000)
    }
  }
  listen()
  return () => {
    isOver = true
    source?.close()
  }
}
