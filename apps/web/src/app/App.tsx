import { readAloud } from '@flugpost/app/article'
import { chatPanel, openChat, useChatEvents } from '@flugpost/app/chat'
import { queries, useClient, useData, useLiveUpdates } from '@flugpost/app/data'
import { useHome } from '@flugpost/app/home'
import { number, plural, t } from '@flugpost/app/language'
import {
  inputOf,
  onlyUnread,
  searchExamples,
  useEmptyReason,
  useMarkAll,
  useRefresh,
  useSearchHint,
} from '@flugpost/app/lists'
import { ruleAbout } from '@flugpost/app/rules'
import { canListen, pause, speech } from '@flugpost/app/speech'
import { useSyncStopped } from '@flugpost/app/sync'
import { dismiss, toasts } from '@flugpost/app/toast'
import { isHeld, type Notice, type Plugin } from '@flugpost/core'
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
import { type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { PluginPage, useNewArticleHooks, usePlugins } from '../plugins/host.tsx'
import { useArticleActions } from '../reading/actions.ts'
import { ArticleList, treeOpen } from '../reading/List.tsx'
import { noteEditor, Reader } from '../reading/Reader.tsx'
import { SendTo, sendTo } from '../reading/SendTo.tsx'
import { SpeechBar } from '../reading/SpeechBar.tsx'
import { openNeighbor, shown } from '../reading/shown.ts'
import { feedsInOrder, Tree } from '../reading/Tree.tsx'
import { loadedTheme, loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import {
  Button,
  cx,
  Dialog,
  Empty,
  IconButton,
  Loading,
  Menu,
  Problem,
  Spinner,
} from '../ui/index.tsx'
import { ChatPage, ChatPanel } from '../views/Chat.tsx'
import { saveToBrowserFolder } from './folder.ts'
import { useKeys } from './keys.ts'
import { useMoves } from './moves.ts'
import {
  Careful,
  Feeds,
  loadParts,
  RuleAboutArticle,
  SettingsView,
  Shortcuts,
  Summaries,
  Welcome,
} from './parts.tsx'
import { platform } from './platform.ts'
import {
  cameBack,
  goBack,
  navigate,
  pathOf,
  type Route,
  useReturnToPlace,
  useRoute,
} from './router.ts'
import { useShell } from './shell.ts'
import { play, tuneSound } from './sound.ts'
import { applyLook, look, lookOf } from './theme.ts'
import { usePageTitle } from './title.ts'
import './voice.ts'

const lists = new Set<Route['view']>([
  'unread',
  'all',
  'alerts',
  'bookmarks',
  'feed',
  'folder',
  'search',
])

/** Whoever skipped the first screen is not asked again on this device. */
const startedKey = 'flugpost:started'

/** The theme of the settings, once its code and pictures are here. Until then the old one stays. */
function useTheme(): ThemeModule | undefined {
  const { data: settings } = useData('settings.get')
  const { data: plugins } = useData('plugins.list')
  const now = look.use()
  const [theme, setTheme] = useState(() => loadedTheme(now.theme))
  useEffect(() => {
    if (settings && plugins) look.set(lookOf(settings, plugins as Plugin[]))
  }, [settings, plugins])
  useEffect(() => {
    let old = false
    void loadTheme(now.theme).then((next) => {
      if (old) return
      const change = () => {
        applyLook(now)
        setTheme(next)
      }
      change()
    })
    return () => {
      old = true
    }
  }, [now])
  useEffect(() => {
    if (settings) tuneSound({ theme: now.theme, on: settings.sounds, volume: settings.volume })
  }, [settings, now.theme])
  return theme
}

export function App() {
  const client = useClient()
  useLiveUpdates(client)
  useChatEvents()
  const theme = useTheme()
  const { data: feeds, error } = useData('feeds.list')
  // Someone without feeds sees the welcome screen until they are done there, also after they added the first one.
  const [welcoming, setWelcoming] = useState<boolean>()
  if (feeds && welcoming === undefined)
    setWelcoming(feeds.feeds.length === 0 && localStorage.getItem(startedKey) !== 'yes')
  // Whoever only looks at the way to a server comes back to the first screen.
  const [syncing, setSyncing] = useState(false)
  const { view } = useRoute()
  if (syncing && view !== 'settings') {
    setSyncing(false)
    if (feeds?.feeds.length) setWelcoming(false)
  }
  useTimeZone()
  useShell(Boolean(error || (theme && feeds)))
  if (error && !feeds)
    return (
      <div className="grid h-full place-items-center">
        <Problem error={error} retry={() => void queries.refetchQueries()} />
      </div>
    )
  if (!theme || !feeds) return <Loading />
  if (welcoming && !syncing)
    return (
      <Suspense fallback={<Loading />}>
        <Welcome
          theme={theme}
          onDone={() => {
            localStorage.setItem(startedKey, 'yes')
            setWelcoming(false)
          }}
          onSync={() => {
            navigate({ view: 'settings', id: 'sync' })
            setSyncing(true)
          }}
        />
        <Toasts />
      </Suspense>
    )
  return <Main theme={theme} />
}

/** Quiet hours and daily summaries need to know when it is night here. */
function useTimeZone() {
  const client = useClient()
  const { data: settings } = useData('settings.get')
  const zone = settings?.timeZone
  useEffect(() => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone
    if (zone && here && zone !== here)
      void client.call('settings.update', { timeZone: here }).catch(() => {})
  }, [client, zone])
}

function Main({ theme }: { theme: ThemeModule }) {
  const route = useRoute()
  const [help, setHelp] = useState(false)
  useShortcuts(() => setHelp(true))
  useNewArticleHooks()
  useAlerts()
  useSyncStopped(route.view === 'settings', () => navigate({ view: 'settings', id: 'sync' }))
  useFolderSaving()
  useMoves()
  useMoveSound(route)
  useReturnToPlace(route)
  const isRule = Boolean(ruleAbout.use())
  useEffect(() => {
    const timer = setTimeout(loadParts, 3000)
    return () => clearTimeout(timer)
  }, [])
  const isList = lists.has(route.view)
  const nav = useNav(route).find(({ on }) => on)?.label
  const tab =
    route.view === 'feeds' &&
    { discover: t('Discover'), statistics: t('Statistics') }[route.id as 'discover' | 'statistics']
  const place = tab || nav
  usePageTitle(
    route.article || isList
      ? undefined
      : route.view === 'settings'
        ? t('Settings')
        : route.view === 'chat'
          ? t('Assistant')
          : place,
  )
  const { Scene } = theme
  return (
    <div
      className="app"
      data-view={route.view}
      data-kind={
        route.article && !isList
          ? 'article'
          : isList
            ? 'reading'
            : route.view === 'home'
              ? 'home'
              : 'page'
      }
      data-article={Boolean(route.article)}
    >
      {/* biome-ignore lint/a11y/useValidAnchor: the address holds the page, so the jump needs a handler */}
      <a
        href="#main"
        className="skip"
        onClick={(event) => {
          event.preventDefault()
          document.querySelector<HTMLElement>('main')?.focus()
        }}
      >
        {t('Skip to the content')}
      </a>
      <Scene view={route.view} reading={Boolean(route.article)} />
      <Top route={route} />
      <main className="main" id="main" tabIndex={-1}>
        <Careful place={`${route.view} ${route.id} ${route.article}`}>
          <Suspense fallback={<Loading />}>
            <Screen route={route} theme={theme} />
          </Suspense>
        </Careful>
      </main>
      <Tabs route={route} />
      <SpeechBar />
      <ChatPanel />
      <SendTo />
      {isRule && (
        <Careful place="rule">
          <Suspense>
            <RuleAboutArticle />
          </Suspense>
        </Careful>
      )}
      <Dialog title={t('Keyboard')} open={help} onClose={() => setHelp(false)} wide>
        <Careful place="keyboard">
          <Suspense fallback={<Loading />}>
            <Shortcuts />
          </Suspense>
        </Careful>
      </Dialog>
      <Toasts />
    </div>
  )
}

function Screen({ route, theme }: { route: Route; theme: ThemeModule }): ReactNode {
  if (lists.has(route.view)) return <Reading route={route} theme={theme} />
  // From Home, a summary or a chat an article opens as a page of its own.
  if (route.article) {
    if (route.view === 'home') opened = route.article
    return <Reader route={route} hero={theme.Hero} alone />
  }
  switch (route.view) {
    case 'summaries':
      return <Summaries id={route.id} />
    case 'feeds':
      return <Feeds tab={route.id} />
    case 'chat':
      return <ChatPage />
    case 'settings':
      return <SettingsView id={route.id} />
    case 'plugin':
      return <PluginPage id={route.id ?? ''} />
    default:
      return <HomeScreen theme={theme} />
  }
}

function HomeScreen({ theme: { Home } }: { theme: ThemeModule }) {
  const { isPending, error, retry, ...home } = useHome(cameBack)
  const refresh = useRefresh(openFeeds)
  const { isWaiting, broken } = useEmptyReason({ view: 'home' })
  const { data: feeds } = useData('feeds.list')
  const hasFeeds = feeds?.feeds.length !== 0
  useEffect(() => {
    if (isPending || !cameBack() || !opened) return
    const path = pathOf({ view: 'home', article: opened })
    // The page scrolls to its old place first.
    const timer = setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      document
        .querySelector<HTMLElement>(`#main a[href="${CSS.escape(path)}"]:not([tabindex="-1"])`)
        ?.focus({ preventScroll: true })
    }, 150)
    return () => clearTimeout(timer)
  }, [isPending])
  if (isPending) return <Loading />
  if (error) return <Problem error={error} retry={retry} />
  if (home.latest.length === 0)
    return (
      <div className="page">
        <div className="page-inner panel page-panel">
          {isWaiting ? (
            <Fetching />
          ) : broken.length > 0 ? (
            <Broken broken={broken} />
          ) : (
            <Empty
              title={hasFeeds ? t('Nothing here yet') : t('You have no feeds yet')}
              action={
                <>
                  <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
                    {t('Discover feeds')}
                  </Button>
                  {hasFeeds ? (
                    <Button onClick={() => void refresh()}>{t('Check for new articles')}</Button>
                  ) : (
                    <Button onClick={() => navigate({ view: 'feeds', id: 'add' })}>
                      {t('Add a website')}
                    </Button>
                  )}
                </>
              }
            >
              {hasFeeds
                ? t('Articles appear here as soon as your feeds have some.')
                : t('Choose some, and their articles appear here.')}
            </Empty>
          )}
        </div>
      </div>
    )
  return <Home home={home} />
}

const openFeeds = () => navigate({ view: 'feeds' })

/** The story that was opened last on Home. Coming back puts the focus there again. */
let opened: string | undefined

const Fetching = () => (
  <Empty title={t('Fetching your first articles')} action={<Spinner className="size-6" />}>
    {t('This takes a few seconds. They appear here on their own.')}
  </Empty>
)

/** Says which feeds could not be loaded and why, instead of pretending that there is no news. */
function Broken({ broken }: { broken: { id: string; title: string; error: string }[] }) {
  const refresh = useRefresh(openFeeds)
  const [first] = broken
  if (!first) return null
  return (
    <Empty
      title={
        broken.length === 1
          ? t('{name} could not be loaded', { name: first.title })
          : plural(broken.length, '', '{n} feeds could not be loaded')
      }
      action={
        <>
          <Button
            look="solid"
            onClick={() => void refresh(broken.length === 1 ? first.id : undefined)}
          >
            {t('Try again')}
          </Button>
          <Button onClick={openFeeds}>{t('Show your feeds')}</Button>
        </>
      }
    >
      {broken.length === 1
        ? first.error
        : broken
            .slice(0, 3)
            .map(({ title, error }) => `${title}: ${error}`)
            .join(' ')}
    </Empty>
  )
}

function Reading({ route, theme }: { route: Route; theme: ThemeModule }) {
  const { data } = useData('feeds.list')
  // The assistant needs the room of the feeds.
  const isAsking = chatPanel.use().open
  const tree = treeOpen.use() && !isAsking
  const feed = data?.feeds.find(({ id }) => id === route.id)
  const folder = data?.folders.find(({ id }) => id === route.id)
  const titles: Partial<Record<Route['view'], string>> = {
    unread: t('Unread'),
    all: t('All articles'),
    alerts: t('Alerts'),
    bookmarks: t('Bookmarks'),
    search: t('Search'),
    feed: feed?.title ?? t('Feed'),
    folder: folder?.name ?? t('Folder'),
  }
  usePageTitle(route.article ? undefined : titles[route.view])
  return (
    <div className="reading" data-tree={tree} data-open={Boolean(route.article)}>
      {tree && (
        <aside className="pane tree">
          <div className="pane-scroll px-3 pb-6">
            <Tree route={route} />
          </div>
        </aside>
      )}
      <ArticleList
        key={route.view === 'search' ? 'search' : `${route.view} ${route.id}`}
        route={route}
        title={titles[route.view] ?? ''}
        heading={route.view === 'search' ? <SearchBox route={route} /> : undefined}
        empty={<NothingHere route={route} />}
      />
      {route.article ? (
        <Reader route={route} hero={theme.Hero} />
      ) : (
        <div className="pane article reader-blank">
          <Hint route={route} />
        </div>
      )}
    </div>
  )
}

function Hint({ route }: { route: Route }) {
  const { list, ids } = shown.use()
  const isEmpty = list.view === route.view && list.id === route.id && ids.length === 0
  return (
    <p className="hint-keys">
      {!isEmpty && (
        <>
          <kbd className="kbd">j</kbd> {t('opens the first article')}{' '}
        </>
      )}
      <kbd className="kbd">?</kbd> {t('shows all keys')}
    </p>
  )
}

function SearchBox({ route }: { route: Route }) {
  const [text, setText] = useState(route.id ?? '')
  useEffect(() => {
    if (text.trim() === (route.id ?? '')) return
    const timer = setTimeout(
      () => navigate({ view: 'search', id: text.trim() || undefined }, { replace: true }),
      250,
    )
    return () => clearTimeout(timer)
  }, [text, route.id])
  return (
    <label className="relative min-w-0 flex-1">
      <Search
        aria-hidden
        className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted"
      />
      <input
        id="search"
        type="search"
        className="input !min-h-9 !ps-9"
        aria-label={t('Search all articles')}
        placeholder={t('Search all articles')}
        // biome-ignore lint/a11y/noAutofocus: the person opened the search to type
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.currentTarget.blur()
          if (event.key === 'Enter' || event.key === 'ArrowDown') {
            event.preventDefault()
            event.currentTarget.blur()
            document.querySelector<HTMLElement>('.list .row')?.focus()
          }
        }}
      />
    </label>
  )
}

function NothingHere({ route }: { route: Route }) {
  const { isWaiting, broken } = useEmptyReason(route)
  const hint = useSearchHint(route.view === 'search' ? route.id : undefined)
  const isFiltered = onlyUnread.use()
  const { data } = useData('feeds.list')
  if (data?.feeds.length === 0 && (route.view === 'unread' || route.view === 'all'))
    return (
      <Empty
        title={t('No feeds yet')}
        action={
          <Button look="solid" onClick={() => navigate({ view: 'feeds', id: 'discover' })}>
            {t('Discover feeds')}
          </Button>
        }
      >
        {t('Follow a few websites, and their new articles appear here.')}
      </Empty>
    )
  if (route.view !== 'bookmarks' && route.view !== 'alerts' && route.view !== 'search') {
    if (isWaiting) return <Fetching />
    // Among several feeds, one that fails is no reason for the others to be empty.
    const isEveryOne = broken.length === data?.feeds.length
    if (broken.length > 0 && (route.view === 'feed' || route.view === 'all' || isEveryOne))
      return <Broken broken={broken} />
  }
  if (isFiltered && (route.view === 'feed' || route.view === 'folder'))
    return (
      <Empty
        title={t('All read')}
        action={
          <Button onClick={() => onlyUnread.set(false)}>{t('Show read articles too')}</Button>
        }
      />
    )
  switch (route.view) {
    case 'unread':
      return (
        <Empty
          title={t('All read')}
          action={
            <Button onClick={() => navigate({ view: 'all' })}>{t('Show all articles')}</Button>
          }
        >
          {t('New articles appear here as they arrive.')}
        </Empty>
      )
    case 'bookmarks':
      if (route.id === 'notes')
        return (
          <Empty title={t('No notes yet')}>
            {t('Press n in an article and write down what matters to you.')}
          </Empty>
        )
      return (
        <Empty title={t('No bookmarks yet')}>
          {t(
            matchMedia('(pointer: coarse)').matches
              ? 'Tap the bookmark while you read. Bookmarks stay, even when their feed is gone.'
              : 'Press s or the bookmark button in an article. Bookmarks stay, even when their feed is gone.',
          )}
        </Empty>
      )
    case 'alerts':
      return (
        <Empty
          title={t('No alerts')}
          action={
            <Button onClick={() => navigate({ view: 'settings', id: 'notifications' })}>
              {t('Set up an alert')}
            </Button>
          }
        >
          {t(
            'Name the words that matter to you, and Flugpost tells you at once when they come up.',
          )}
        </Empty>
      )
    case 'search':
      return route.id ? (
        <Empty title={t('Nothing found')}>{hint ?? t('Try fewer or shorter words.')}</Empty>
      ) : (
        <SearchHelp />
      )
    default:
      return <Empty title={t('No articles yet')}>{t('This feed has not sent any.')}</Empty>
  }
}

const SearchHelp = () => (
  <div className="px-5 py-6">
    <h2 className="head text-lg">{t('Search titles, texts and outlets')}</h2>
    <dl className="mt-3 grid gap-2.5 text-[0.9375rem]">
      {searchExamples.map(([example, meaning]) => (
        <div key={example}>
          <dt>
            <a
              className="font-medium underline decoration-line underline-offset-4 hover:decoration-current"
              href={pathOf({ view: 'search', id: example })}
            >
              {example}
            </a>
          </dt>
          <dd className="text-muted text-sm">{t(meaning)}</dd>
        </div>
      ))}
    </dl>
  </div>
)

function useNav(route: Route) {
  const { data } = useData('home.get')
  const inside = (view: Route['view']) => route.view === view
  return [
    { label: t('Home'), icon: House, to: { view: 'home' } as Route, on: inside('home') },
    {
      label: t('Unread'),
      icon: Inbox,
      to: { view: 'unread' } as Route,
      on: ['unread', 'all', 'feed', 'folder', 'alerts'].includes(route.view),
      count: data?.unread,
    },
    {
      label: t('Bookmarks'),
      icon: Bookmark,
      to: { view: 'bookmarks' } as Route,
      on: inside('bookmarks'),
    },
    {
      label: t('Summaries'),
      icon: ScrollText,
      to: { view: 'summaries' } as Route,
      on: inside('summaries'),
    },
    { label: t('Feeds'), icon: Rss, to: { view: 'feeds' } as Route, on: inside('feeds') },
  ]
}

function Top({ route }: { route: Route }) {
  const { data: notices } = useData('notices.list', { status: 'new' })
  const alerts = notices?.filter(({ kind }) => kind === 'alert').length ?? 0
  const pages = usePlugins().filter(({ hooks }) => hooks.page)
  return (
    <header className="top">
      <a href={pathOf({ view: 'home' })} className="brand">
        Flugpost
      </a>
      <nav className="nav" aria-label={t('Main')}>
        {useNav(route).map(({ label, to, on, count }) => (
          <a key={pathOf(to)} href={pathOf(to)} aria-current={on ? 'page' : undefined}>
            {label}
            {count ? <span className="count">{number(count)}</span> : null}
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

const Tabs = ({ route }: { route: Route }) => (
  <nav className="tabs" aria-label={t('Main')}>
    {useNav(route)
      .slice(0, 5)
      .map(({ label, icon: Icon, to, on }) => (
        <a key={pathOf(to)} href={pathOf(to)} aria-current={on ? 'page' : undefined}>
          <Icon aria-hidden />
          {label}
        </a>
      ))}
  </nav>
)

export function Toasts() {
  const list = toasts.use()
  const box = useRef<HTMLDivElement>(null)
  // As a popover the messages also show above an open dialog.
  useEffect(() => {
    const popover = box.current
    if (!popover) return
    if (popover.matches(':popover-open')) popover.hidePopover()
    if (list.length > 0) popover.showPopover()
  }, [list.length])
  return (
    <div ref={box} popover="manual" className="toasts" role="status">
      {list.map(({ id, text, tone, undo, action }) => (
        <div key={id} className={cx('toast', tone === 'error' && 'toast-error')}>
          <span className="py-1">{text}</span>
          {(undo || action) && (
            <button
              type="button"
              className="shrink-0 rounded-ui px-3 py-1 font-semibold underline-offset-4 hover:underline"
              onClick={() => {
                dismiss(id)
                undo?.()
                action?.run()
              }}
            >
              {undo ? t('Undo') : action?.label}
            </button>
          )}
          {!undo && !action && <span className="w-1" />}
        </div>
      ))}
    </div>
  )
}

function useShortcuts(help: () => void) {
  const route = useRoute()
  const client = useClient()
  const actions = useArticleActions()
  const markAll = useMarkAll()
  const refresh = useRefresh(openFeeds)
  const article = async () => {
    if (!route.article) return undefined
    return queries.fetchQuery({
      queryKey: ['articles.get', { id: route.article }],
      queryFn: () => client.call('articles.get', { id: route.article ?? '' }),
    })
  }
  const next = () => {
    if (openNeighbor(1)) play('open')
  }
  const go = (view: Route['view']) => () => navigate({ view })
  /** The next feed with something to read, in the order of the feed list. */
  const openFeedAround = async (step: 1 | -1) => {
    const data = await queries.ensureQueryData({
      queryKey: ['feeds.list', {}],
      queryFn: () => client.call('feeds.list', {}),
    })
    const all = feedsInOrder(data)
    const at = all.findIndex(({ id }) => route.view === 'feed' && id === route.id)
    const rest = step > 0 ? all.slice(at + 1) : all.slice(0, Math.max(at, 0)).reverse()
    const next = rest.find(({ unread }) => unread > 0)
    if (!next) return
    navigate({ view: 'feed', id: next.id })
    // After the list has changed, so that the feed is in sight.
    requestAnimationFrame(() =>
      document.querySelector('.tree [aria-current="page"]')?.scrollIntoView({ block: 'nearest' }),
    )
  }
  useKeys({
    j: next,
    k: () => {
      if (openNeighbor(-1)) play('open')
    },
    ArrowRight: () => route.article && next(),
    ArrowLeft: () => route.article && openNeighbor(-1),
    Escape: () => {
      if (chatPanel.get().open) chatPanel.set((panel) => ({ ...panel, open: false }))
      else if (route.article) goBack({ view: route.view, id: route.id })
    },
    Space: (event) => {
      const box = document.querySelector('.reader')
      if (!box || (event.target as HTMLElement).closest('button, a, summary')) return
      event.preventDefault()
      const isEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4
      const more = box.querySelector<HTMLButtonElement>('[data-whole]')
      if (isEnd && more) more.click()
      else if (isEnd) next()
      else box.scrollBy({ top: box.clientHeight * 0.85, behavior: 'smooth' })
    },
    n: async (event) => {
      event.preventDefault()
      const now = await article()
      if (now) noteEditor.set(now.id)
    },
    o: () => sendTo.set(route.article),
    m: async () => {
      const now = await article()
      if (now) await actions.readStory(now, !now.read)
    },
    s: async () => {
      const now = await article()
      if (now) await actions.bookmark(now.id, !now.bookmarked)
    },
    l: async () => {
      const reading = speech.get()
      if (reading && (!route.article || reading.id === route.article))
        return pause(!reading.isPaused)
      const now = await article()
      if (now && canListen()) void readAloud(client, now)
    },
    v: async () => {
      const now = await article()
      if (now) actions.openOriginal(now)
    },
    a: (event) => {
      event.preventDefault()
      openChat({ articleId: route.article })
    },
    A: () => {
      if (lists.has(route.view) && route.view !== 'bookmarks') void markAll(inputOf(route))
    },
    r: () => void refresh(),
    z: () => {
      const last = toasts.get().findLast(({ undo }) => undo)
      if (!last) return
      dismiss(last.id)
      last.undo?.()
    },
    '/': (event) => {
      event.preventDefault()
      flushSync(() => navigate({ view: 'search' }))
      document.getElementById('search')?.focus()
    },
    '?': help,
    J: () => openFeedAround(1),
    K: () => openFeedAround(-1),
    'g h': go('home'),
    'g a': go('all'),
    'g u': go('unread'),
    'g b': go('bookmarks'),
    'g s': go('summaries'),
    'g f': go('feeds'),
  })
}

/** Alerts and other news that arrive while the app is open. */
function useAlerts() {
  const { data: settings } = useData('settings.get')
  const { data: notices } = useData('notices.list', { status: 'new' })
  const seen = useRef<Set<string>>(undefined)
  const client = useClient()
  const route = useRoute()
  useEffect(() => {
    if (!notices || !settings) return
    const { notifications, timeZone } = settings
    const { channels, enabled } = notifications
    const known = seen.current
    // What is held at night stays unknown, so it still shows up in the morning.
    const isDue = ({ id, kind }: Notice) =>
      !known || known.has(id) || !isHeld(notifications, timeZone, Date.now(), kind)
    seen.current = new Set(notices.filter(isDue).map(({ id }) => id))
    if (!known) return
    // A connection may want to hear about new articles although this screen does not.
    const fresh = notices.filter(
      (notice) => !known.has(notice.id) && isDue(notice) && (notice.kind !== 'news' || enabled),
    )
    if (fresh.length === 0) return
    play(fresh.some(({ kind }) => kind === 'alert') ? 'alert' : 'news')
    if (!channels.includes('app')) return
    void (channels.includes('push') ? isPushedHere() : Promise.resolve(false)).then((isPushed) => {
      if (isPushed) return // Once is enough.
      for (const { title, body, articleId, summaryId } of fresh.slice(0, 3))
        platform().notify(
          title,
          body,
          articleId
            ? pathOf({ view: 'alerts', article: articleId })
            : summaryId
              ? pathOf({ view: 'summaries', id: summaryId })
              : pathOf({ view: 'unread' }),
        )
    })
  }, [notices, settings])
  useEffect(() => {
    if (route.view === 'alerts' && notices?.length)
      void client.call('notices.see', {}).catch(() => {})
  }, [route.view, notices, client])
}

async function isPushedHere(): Promise<boolean> {
  const worker = await navigator.serviceWorker?.getRegistration()
  return Boolean(await worker?.pushManager?.getSubscription())
}

function useFolderSaving() {
  const client = useClient()
  const { data } = useData('markdown.state')
  useEffect(() => {
    if (!data) return
    const save = () => void saveToBrowserFolder(client).catch(() => {})
    save()
    return client.subscribe((event) => {
      if (
        event.type === 'changed' &&
        event.topics.some((topic) => topic === 'articles' || topic === 'summaries')
      )
        setTimeout(save, 1500)
    })
  }, [client, data])
}

function useMoveSound(route: Route) {
  const before = useRef(route)
  useEffect(() => {
    const old = before.current
    before.current = route
    if (route.article && route.article !== old.article) play('open')
    else if (route.view !== old.view || route.id !== old.id) play('move')
  }, [route])
}
