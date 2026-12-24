import { openChat } from '@flugpost/app/chat'
import { useData } from '@flugpost/app/data'
import { plural, t } from '@flugpost/app/language'
import { store } from '@flugpost/app/store'
import {
  Bell,
  Blocks,
  Bookmark,
  Settings as Gear,
  House,
  Inbox,
  MessageCircle,
  Rss,
  ScrollText,
  Search,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { usePlugins } from '../plugins/enabled.ts'
import { CheckNow } from '../reading/trouble.tsx'
import { Count, IconButton } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { useAlertCount } from './alerts.ts'
import { isAsking } from './asking.ts'
import { platform } from './platform.ts'
import { isIncoming, navigate, pathOf, type Route } from './router.ts'

function useNav({ view }: Route) {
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

/** The bar at the top. A phone has the pages in the bar at its bottom instead. */
export function Top({ route }: { route: Route }) {
  const alerts = useAlertCount()
  const pages = usePlugins().filter(({ hooks }) => hooks.page)
  const { page: own } = platform()
  const names = useRef<HTMLElement>(null)
  const isAsked = isAsking.use()
  // biome-ignore lint/correctness/useExhaustiveDependencies: another page, or less room beside the assistant
  useLayoutEffect(() => {
    names.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
  }, [route.view, isAsked])
  return (
    <header className="top">
      <a href={pathOf({ view: 'home' })} className="brand">
        Flugpost
      </a>
      {own && (
        <span className="own-page">
          <a href={pathOf({ view: 'settings', id: own[0] })}>{t(own[1])}</a>
        </span>
      )}
      <nav
        ref={names}
        className="nav"
        aria-label={t('Main')}
        onWheel={({ currentTarget, deltaY }) => {
          currentTarget.scrollLeft += deltaY
        }}
      >
        {useNav(route).map(({ label, to, on, count }) => (
          <a key={pathOf(to)} href={pathOf(to)} aria-current={on ? 'page' : undefined}>
            <span className="nav-name" data-name={label}>
              {label}
            </span>
            <Count value={count} />
          </a>
        ))}
      </nav>
      <div className="tools">
        {alerts > 0 && (
          <IconButton
            label={plural(alerts, '{n} new alert', '{n} new alerts')}
            className="relative"
            onClick={() => navigate({ view: 'alerts' })}
          >
            <Bell className="size-[1.2rem]" />
            <span className="absolute end-1.5 top-1.5 size-2.5 rounded-full bg-scene-accent" />
          </IconButton>
        )}
        <CheckNow className="check-all" />
        <IconButton label={t('Search')} shortcut="/" onClick={() => navigate({ view: 'search' })}>
          <Search className="size-[1.2rem]" />
        </IconButton>
        <IconButton label={t('Assistant')} shortcut="a" onClick={() => openChat()}>
          <MessageCircle className="size-[1.2rem]" />
        </IconButton>
        {pages.length > 0 && (
          <Menu
            label={t('Plugins')}
            trigger={<Blocks className="size-[1.2rem]" />}
            items={[
              ...pages.map((plugin) => ({
                label: plugin.hooks.page?.title ?? plugin.name,
                run: () => navigate({ view: 'plugin', id: plugin.id }),
              })),
              'line' as const,
              {
                label: t('Manage plugins'),
                run: () => navigate({ view: 'settings', id: 'plugins' }),
              },
            ]}
          />
        )}
        <IconButton
          label={t('Settings')}
          onClick={() => navigate({ view: 'settings' })}
          aria-current={route.view === 'settings' ? 'page' : undefined}
        >
          <Gear className="size-[1.2rem]" />
        </IconButton>
      </div>
    </header>
  )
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
