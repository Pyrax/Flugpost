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
import { type MouseEvent, useEffect, useLayoutEffect, useRef } from 'react'
import { usePlugins } from '../plugins/enabled.ts'
import { CheckNow } from '../reading/trouble.tsx'
import { Count, cx, IconButton, IconLink } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { useAlertCount } from './alerts.ts'
import { askAssistant, isAsking } from './asking.ts'
import { platform, useSingle } from './platform.ts'
import { isIncoming, navigate, pathOf, type Route, readRoute, switchTo, uncover } from './router.ts'

/**
 * The pages. A phone has the lists of what came in above Home, and a page for all feeds. In a wide window both are one:
 * Feeds is what came in, with all feeds beside it.
 */
function useNav({ view }: Route) {
  const { data } = useData('home.get')
  const isSingle = useSingle()
  const entry = (to: Route['view'], label: string, icon: typeof House, count?: number) => ({
    label: t(label),
    icon,
    to: { view: to } as Route,
    on: view === to || (to === 'unread' && (isIncoming(view) || (view === 'feeds' && !isSingle))),
    count,
  })
  return {
    home: entry('home', 'Home', House),
    incoming: entry('unread', isSingle ? 'Unread' : 'Feeds', isSingle ? Inbox : Rss, data?.unread),
    bookmarks: entry('bookmarks', 'Bookmarks', Bookmark),
    summaries: entry('summaries', 'Summaries', ScrollText),
    feeds: entry('feeds', 'Feeds', Rss),
    isSingle,
  }
}

/** With Ctrl it opens another tab of the browser, and the page that is open already goes to its top, see router.ts. */
const switchOn = (event: MouseEvent, to: Route, isForAll?: boolean) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || pathOf(to) === pathOf(readRoute())) return
  event.preventDefault()
  switchTo(to, isForAll)
}

/** The bar at the top. A phone has the pages in the bar at its bottom instead. */
export function Top({ route }: { route: Route }) {
  const alerts = useAlertCount()
  const pages = usePlugins().filter(({ hooks }) => hooks.page)
  const { page: own } = platform()
  const names = useRef<HTMLElement>(null)
  const isAsked = isAsking.use()
  const { home, incoming, bookmarks, summaries, feeds, isSingle } = useNav(route)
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
        {[home, incoming, bookmarks, summaries, ...(isSingle ? [feeds] : [])].map(
          ({ label, to, on, count }) => (
            <a
              key={pathOf(to)}
              href={pathOf(to)}
              aria-current={on ? 'page' : undefined}
              onClick={(event) => switchOn(event, to, !isSingle)}
            >
              <span className="nav-name" data-name={label}>
                {label}
              </span>
              <Count value={count} />
            </a>
          ),
        )}
      </nav>
      <div className="tools">
        <IconLink
          label={plural(alerts, '{n} new alert', '{n} new alerts')}
          className={cx('relative', alerts === 0 && 'bell-off')}
          to={{ view: 'alerts' }}
        >
          <Bell className="size-[1.2rem]" />
          <span className="absolute end-1.5 top-1.5 size-2.5 rounded-full bg-scene-accent" />
        </IconLink>
        <CheckNow className="check-all" />
        <IconLink label={t('Search')} shortcut="/" to={{ view: 'search' }}>
          <Search className="size-[1.2rem]" />
        </IconLink>
        <IconButton
          label={t('Assistant')}
          shortcut="a"
          className="to-chat"
          onClick={() => askAssistant()}
        >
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
        <IconLink
          label={t('Settings')}
          to={{ view: 'settings' }}
          aria-current={route.view === 'settings' ? 'page' : undefined}
        >
          <Gear className="size-[1.2rem]" />
        </IconLink>
      </div>
    </header>
  )
}

/** Whether Home was the front page or a list when it was left. A feed was only a look from Feeds. */
const lastHome = store<Route>({ view: 'home' })

/** The bar at the bottom of a phone. Above Home stands what else it can show, see Filters.tsx. */
export function Tabs({ route }: { route: Route }) {
  const { view, id } = route
  const last = lastHome.use()
  const { home, bookmarks, summaries, feeds } = useNav(route)
  const isList = isIncoming(view)
  useEffect(() => {
    if (view === 'home') lastHome.set({ view })
    else if (isIncoming(view) && view !== 'feed') lastHome.set({ view: 'unread' })
  }, [view])
  const place = isList ? { view, id } : home.on ? home.to : last
  const tabs = [{ ...home, on: home.on || isList, to: place }, bookmarks, summaries, feeds]
  return (
    <nav className="tabs" aria-label={t('Main')}>
      {tabs.map(({ label, icon: Icon, to, on }) => (
        <a
          key={label}
          href={pathOf(to)}
          aria-current={on ? 'page' : undefined}
          onClick={(event) => {
            // On the open page, the assistant goes first. Then an article gives way to its list, the list goes to its
            // top, and one more tap leads from there to the front page.
            if (on && uncover()) return event.preventDefault()
            const isDown = document.querySelector('.list > .pane-scroll')?.scrollTop
            const isAtTop = on && isList && !route.article && !isDown
            switchOn(event, isAtTop ? { view: 'home' } : to, true)
          }}
        >
          <Icon aria-hidden />
          {label}
        </a>
      ))}
    </nav>
  )
}
