import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import { Bookmark, House, Inbox, Rss, ScrollText } from 'lucide-react'
import { useEffect } from 'react'
import { isIncoming, navigate, pathOf, type Route } from './router.ts'

export function useNav({ view }: Route) {
  const { data } = useData('home.get')
  const entry = (to: Route['view'], label: string, icon: typeof House, count?: number) => ({
    label: t(label),
    icon,
    to: { view: to } as Route,
    on: view === to || (to === 'unread' && isIncoming(view)),
    count,
  })
  return [
    entry('home', 'Home', House),
    entry('unread', 'Unread', Inbox, data?.unread),
    entry('bookmarks', 'Bookmarks', Bookmark),
    entry('summaries', 'Summaries', ScrollText),
    entry('feeds', 'Feeds', Rss),
  ]
}

/** Whether Home was the front page or the list when it was left. */
const lastHome = store<Route>({ view: 'home' })

/** The bar at the bottom of a phone. Above Home stands what else it can show, see Filters.tsx. */
export function Tabs({ route }: { route: Route }) {
  const { view, id } = route
  const last = lastHome.use()
  const [home, , ...others] = useNav(route)
  const isList = isIncoming(view)
  useEffect(() => {
    if (view === 'home' || view === 'unread') lastHome.set({ view })
  }, [view])
  if (!home) return null
  const place = isList ? { view, id } : home.on ? home.to : last
  const tabs = [{ ...home, on: home.on || isList, to: place }, ...others]
  return (
    <nav className="tabs" aria-label={t('Main')}>
      {tabs.map(({ label, icon: Icon, to, on }) => (
        <a
          key={label}
          href={pathOf(to)}
          aria-current={on ? 'page' : undefined}
          onClick={(event) => {
            // The first tap leads to the top of the list, and one more to the front page.
            if (!on || !isList || document.querySelector('.list > .pane-scroll')?.scrollTop) return
            event.preventDefault()
            navigate({ view: 'home' })
          }}
        >
          <Icon aria-hidden />
          {label}
        </a>
      ))}
    </nav>
  )
}
