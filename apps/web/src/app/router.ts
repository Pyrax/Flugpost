import { useSyncExternalStore } from 'react'

export type View =
  | 'home'
  | 'unread'
  | 'all'
  | 'alerts'
  | 'bookmarks'
  | 'feed'
  | 'folder'
  | 'search'
  | 'summaries'
  | 'feeds'
  | 'chat'
  | 'settings'
  | 'plugin'
  | 'invite'
  | 'setup'

export interface Route {
  view: View
  /** What the view shows, such as the id of a feed or the words of a search. */
  id?: string
  /** The article that is open on top of the view. */
  article?: string
}

const views = new Set<string>([
  'home',
  'unread',
  'all',
  'alerts',
  'bookmarks',
  'feed',
  'folder',
  'search',
  'summaries',
  'feeds',
  'chat',
  'settings',
  'plugin',
  'invite',
  'setup',
])

/** Addresses live behind the #, so the app works from any folder, server or window. */
export function parseRoute(hash: string): Route {
  const [path = '', article] = hash.replace(/^#\/?/, '').split('/read/')
  const [view = '', ...rest] = path.split('/')
  const id = rest.join('/')
  const route: Route = views.has(view) ? { view: view as View } : { view: 'home' }
  if (id) route.id = decode(id)
  if (article) route.article = decode(article)
  return route
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export const pathOf = ({ view, id, article }: Route): string =>
  `#/${view}${id ? `/${encodeURIComponent(id)}` : ''}${article ? `/read/${encodeURIComponent(article)}` : ''}`

const listeners = new Set<() => void>()
let current = parseRoute(location.hash)
let steps = 0

const update = () => {
  current = parseRoute(location.hash)
  for (const listener of listeners) listener()
}
addEventListener('hashchange', update)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useRoute = (): Route => useSyncExternalStore(subscribe, () => current)
export const readRoute = () => current

export function navigate(route: Route, { replace = false } = {}): void {
  const path = pathOf(route)
  if (path === location.hash) return
  if (replace) {
    history.replaceState(history.state, '', path)
    update()
  } else {
    steps++
    location.hash = path
  }
}

/** Goes back when there is something to go back to, and otherwise to the given place. */
export function goBack(fallback: Route): void {
  if (steps > 0) {
    steps--
    history.back()
  } else navigate(fallback, { replace: true })
}
