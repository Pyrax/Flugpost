export const views = [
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
] as const

export interface Route {
  view: (typeof views)[number]
  /** What the view shows, such as the id of a feed or the words of a search. */
  id?: string
  /** The article that is open on top of the view. */
  article?: string
}

/** Addresses live behind the #, so the app works from any folder, server or window. */
export function parseRoute(hash: string): Route {
  const [path = '', article] = hash.replace(/^#\/?/, '').split('/read/')
  const [view = '', ...rest] = path.split('/')
  const id = rest.join('/')
  const route: Route = { view: views.find((name) => name === view) ?? 'home' }
  if (id) route.id = decode(id)
  if (article) route.article = decode(article)
  return route
}

/** An address that somebody made up may not be one that can be read. */
export const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

export const pathOf = ({ view, id, article }: Route): string =>
  `#/${view}${id ? `/${encodeURIComponent(id)}` : ''}${article ? `/read/${encodeURIComponent(article)}` : ''}`
