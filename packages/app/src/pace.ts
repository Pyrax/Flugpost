import type { Client, Topic } from '@flugpost/core'

/** Milliseconds until the screen follows a change. It takes in what else changes in that time. */
const soon = 150
const longest = 8000
/** Nobody looks at a hidden window, but its title and what it kept for later should not get too old. */
const whileHidden = 10 * 60_000
/** Alerts of one round come feed by feed, and those of a second are told together. */
const together = 1000

/** What a phone loads for a hidden page is old when someone comes back, and a briefing would be written too early. */
const isAway = () => document.hidden && Boolean(document.documentElement.dataset.shell)

/**
 * Tells what changed in the engine, several changes in a row together. What a person did counts at once. But articles
 * arrive one feed after the other, and loading a screen again for each of them would keep the app busy. So the pauses
 * between them grow, until all feeds are done. A hidden window waits until someone comes back to it, because a server
 * would have to answer it after every round of new articles, all day long. Only alerts cannot wait for that. `tell`
 * loads them, and nothing else.
 */
export function followChanges(
  client: Client,
  reload: (topics: Set<Topic>) => void,
  tell?: () => void,
): () => void {
  let topics = new Set<Topic>()
  let last = 0
  let pause = soon
  let next: { at: number; timer: ReturnType<typeof setTimeout> } | undefined
  let telling: ReturnType<typeof setTimeout> | undefined
  const flush = () => {
    clearTimeout(next?.timer)
    next = undefined
    if (topics.size === 0 || isAway()) return
    const changed = topics
    topics = new Set()
    last = Date.now()
    reload(changed)
  }
  const plan = (at: number) => {
    if (next && next.at <= at) return
    clearTimeout(next?.timer)
    next = { at, timer: setTimeout(flush, at - Date.now()) }
  }
  const tellSoon = () => {
    telling ??= setTimeout(() => {
      telling = undefined
      if (document.hidden) tell?.()
    }, together)
  }
  const onChange = () => document.hidden || flush()
  document.addEventListener('visibilitychange', onChange)
  const stop = client.subscribe((event) => {
    if (event.type === 'refresh' && event.done === event.total && !document.hidden) return flush()
    // Loading a list again for one hidden article would bring the news under the eyes of the reader, see data.ts.
    if (event.type !== 'changed' || event.hidden) return
    for (const topic of event.topics) topics.add(topic)
    const now = Date.now()
    if (document.hidden) {
      // A phone tells them when its round is over, see tell.ts of the web app.
      if (event.topics.includes('notices') && !isAway()) tellSoon()
      return plan(Math.max(now + soon, last + whileHidden))
    }
    // Only what a person or their other devices did comes with their name.
    if (event.userId) return plan(now + soon)
    if (next) return
    pause = now - last > 2 * pause ? soon : Math.min(longest, Math.max(1000, 2 * pause))
    plan(Math.max(now + soon, last + pause))
  })
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    stop()
    clearTimeout(telling)
    flush()
  }
}
