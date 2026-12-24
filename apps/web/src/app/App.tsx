import { readAloud } from '@flugpost/app/article'
import { chatPanel, openChat, useChatEvents } from '@flugpost/app/chat'
import { queries, useClient, useData, useLiveUpdates } from '@flugpost/app/data'
import { editedFolder } from '@flugpost/app/folders'
import { checkHome, isOnHome } from '@flugpost/app/home'
import { number, plural, t } from '@flugpost/app/language'
import {
  onlyUnread,
  searchExamples,
  useEmptyReason,
  useRefresh,
  useSearchHint,
} from '@flugpost/app/lists'
import { ruleAbout } from '@flugpost/app/rules'
import { canListen, pause, speech } from '@flugpost/app/speech'
import { useSyncStopped } from '@flugpost/app/sync'
import { dismiss, toast, toasts, undoLast } from '@flugpost/app/toast'
import type { Client, Plugin } from '@flugpost/core'
import type { Query } from '@tanstack/react-query'
import { Bell, Blocks, Settings as Gear, MessageCircle, Search } from 'lucide-react'
import { Activity, type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { PluginPage, useNewArticleHooks, usePlugins } from '../plugins/host.tsx'
import { ArticleMenu } from '../reading/ArticleMenu.tsx'
import { useArticleActions } from '../reading/actions.ts'
import { ArticleList, treeOpen } from '../reading/List.tsx'
import { noteEditor, Reader } from '../reading/Reader.tsx'
import { SendTo, sendTo } from '../reading/SendTo.tsx'
import { SpeechBar } from '../reading/SpeechBar.tsx'
import { openNeighbor, shown } from '../reading/shown.ts'
import { feedsInOrder, Tree } from '../reading/Tree.tsx'
import { Broken, Checking, Fetching, openFeeds } from '../reading/trouble.tsx'
import { loadedTheme, loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Button, cx, Dialog, Empty, IconButton, Loading, Problem, Spinner } from '../ui/index.tsx'
import { Menu } from '../ui/menu.tsx'
import { ChatPage, ChatPanel, isAsking } from '../views/Chat.tsx'
import { HomeScreen, rememberOpened } from '../views/Home.tsx'
import { useAlerts } from './alerts.ts'
import { serverOffer } from './arrivals.ts'
import { saveToBrowserFolder } from './folder.ts'
import { homeStays } from './glide.ts'
import { useKeys } from './keys.ts'
import { softly, useMoves } from './moves.ts'
import {
  Careful,
  Feeds,
  FeedTools,
  FolderDialog,
  FolderTools,
  loadParts,
  RuleAboutArticle,
  SettingsView,
  Shortcuts,
  Summaries,
  Welcome,
} from './parts.tsx'
import { prepare, prepareStart } from './prepare.ts'
import {
  goBack,
  navigate,
  pathOf,
  type Route,
  readRoute,
  useReturnToPlace,
  useRoute,
} from './router.ts'
import { useShell } from './shell.ts'
import { play, tuneSound } from './sound.ts'
import { Tabs, useNav } from './Tabs.tsx'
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

/** The pictures behind the page. */
const scenery = () =>
  Promise.allSettled(
    [...document.querySelectorAll<HTMLImageElement>('.scene img')]
      .filter((picture) => picture.checkVisibility())
      .map((picture) => picture.decode()),
  )

/** The theme of the settings, once its code and pictures are here. Until then the old one stays. */
function useTheme(): ThemeModule | undefined {
  const { data: settings, isStale } = useData('settings.get')
  const { data: plugins } = useData('plugins.list')
  const now = look.use()
  const [theme, setTheme] = useState(() => loadedTheme(now.theme))
  const shown = useRef(now)
  useEffect(() => {
    // The look of this device is newer than settings that were kept from the last time.
    if (settings && plugins && !isStale)
      look.set((now) => {
        const next = lookOf(settings, plugins as Plugin[])
        return JSON.stringify(next) === JSON.stringify(now) ? now : next
      })
  }, [settings, plugins, isStale])
  useEffect(() => {
    let old = false
    void loadTheme(now.theme).then((next) => {
      if (old) return
      const change = () => {
        applyLook(now)
        setTheme(next)
      }
      // At the start there is nothing yet that could change.
      if (now === shown.current) change()
      else softly(change, scenery)
      shown.current = now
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

/** Home keeps still while someone looks at it. */
const staysOnHome = (query: Query) => isOnHome(query) && readRoute().view === 'home'

export function App() {
  const client = useClient()
  useLiveUpdates(client, staysOnHome, checkHome)
  useChatEvents()
  const theme = useTheme()
  const { data: feeds, error } = useData('feeds.list')
  const isComplete = useFirstPage(client)
  // Someone without feeds sees the welcome screen until they are done there, also after they added the first one.
  const [welcoming, setWelcoming] = useState<boolean>()
  if (feeds && welcoming === undefined)
    setWelcoming(feeds.feeds.length === 0 && localStorage.getItem(startedKey) !== 'yes')
  // Whoever only looks at the way to a server comes back to the first screen.
  const [syncing, setSyncing] = useState(false)
  const { view } = useRoute()
  // The code of a server leads there directly, also before the first feed.
  const offer = serverOffer.use()
  if (welcoming && offer && view === 'settings' && !syncing) setSyncing(true)
  if (syncing && view !== 'settings') {
    setSyncing(false)
    if (feeds?.feeds.length) setWelcoming(false)
  }
  useTimeZone()
  useShell(Boolean(error || (theme && feeds && isComplete)))
  if (error && !feeds)
    return (
      <div className="grid h-full place-items-center">
        <Problem error={error} retry={() => void queries.refetchQueries()} />
      </div>
    )
  if (!theme || !feeds || !isComplete) return <Loading />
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

/** The first page appears as a whole. On a slow server it does not have to be complete. */
function useFirstPage(client: Client): boolean {
  const [needed] = useState(() => prepareStart(client, readRoute()))
  const [isComplete, setComplete] = useState(!needed)
  useEffect(() => {
    const done = () => setComplete(true)
    void needed?.then(done)
    const timer = setTimeout(done, 500)
    return () => clearTimeout(timer)
  }, [needed])
  return isComplete
}

/** What has a way back of its own needs no header on a phone, and a text to read no tabs either. */
function aloneOf({ view, id, article }: Route): 'text' | 'page' | undefined {
  if (article || (view === 'summaries' && id)) return 'text'
  return view === 'settings' && id ? 'page' : undefined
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
  const client = useClient()
  const route = useRoute()
  const [help, setHelp] = useState(false)
  useShortcuts(() => setHelp(true))
  useNewArticleHooks()
  useAlerts()
  useSyncStopped(route.view === 'settings', () => navigate({ view: 'settings', id: 'sync' }))
  useFolderSaving()
  useMoves((route, isReturn) => prepare(client, route, isReturn))
  useMoveSound(route)
  useReturnToPlace(route)
  const isRule = Boolean(ruleAbout.use())
  const isFolder = Boolean(editedFolder.use())
  useEffect(() => {
    const timer = setTimeout(loadParts, 3000)
    return () => clearTimeout(timer)
  }, [])
  const isList = lists.has(route.view)
  const isHome = route.view === 'home' && !route.article
  // Behind an article or another page, Home stays as it is. So whoever comes back finds the same place at once.
  const [hasHome, setHasHome] = useState(isHome)
  const stays = homeStays.use() && route.view === 'home'
  if (isHome && !hasHome) setHasHome(true)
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
      data-alone={aloneOf(route)}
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
      <Checking />
      <main className="main" id="main" tabIndex={-1}>
        {hasHome && (
          <Careful place={`home ${isHome}`}>
            <Activity mode={isHome || stays ? 'visible' : 'hidden'}>
              <HomeScreen theme={theme} />
            </Activity>
          </Careful>
        )}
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
      <ArticleMenu />
      {isRule && (
        <Careful place="rule">
          <Suspense>
            <RuleAboutArticle />
          </Suspense>
        </Careful>
      )}
      {isFolder && (
        <Careful place="folder">
          <Suspense>
            <FolderDialog />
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
    if (route.view === 'home') rememberOpened(route.article)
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
      return null
  }
}

function Reading({ route, theme }: { route: Route; theme: ThemeModule }) {
  const { data } = useData('feeds.list')
  // The assistant needs the room of the feeds.
  const tree = !isAsking.use() && treeOpen.use()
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
        tools={
          route.id &&
          (route.view === 'feed' || route.view === 'folder') && (
            <Suspense>
              {route.view === 'feed' ? <FeedTools id={route.id} /> : <FolderTools id={route.id} />}
            </Suspense>
          )
        }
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
  /** The words that this field knows from the address, or has put there itself. */
  const known = useRef(route.id)
  // biome-ignore lint/correctness/useExhaustiveDependencies: others come from a link or the back button
  useEffect(() => {
    const { view, id } = readRoute()
    if (view !== 'search' || id === known.current) return
    known.current = id
    setText(id ?? '')
  }, [route.id])
  useEffect(() => {
    const id = text.trim() || undefined
    if (id === known.current) return
    const timer = setTimeout(() => {
      known.current = id
      navigate({ view: 'search', id }, { replace: true })
    }, 250)
    return () => clearTimeout(timer)
  }, [text])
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
          if (event.key === 'Escape') {
            // The browser would empty the field.
            event.preventDefault()
            event.currentTarget.blur()
          }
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
    if (broken.length > 0) return <Broken broken={broken} />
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
            {t(
              matchMedia('(pointer: coarse)').matches
                ? 'Open an article, tap the three dots and write down what matters to you.'
                : 'Press n in an article and write down what matters to you.',
            )}
          </Empty>
        )
      return (
        <Empty title={t('No bookmarks yet')}>
          {t(
            matchMedia('(pointer: coarse)').matches
              ? 'Swipe an article to the left, or tap the bookmark while you read. Bookmarks stay, even when their feed is gone.'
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
            <span className="nav-name" data-name={label}>
              {label}
            </span>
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
        <div
          key={id}
          className={cx('toast', tone === 'error' && 'toast-error')}
          // It moves in only once, and not again with every message that comes after it.
          onAnimationEnd={({ currentTarget }) => {
            currentTarget.style.animation = 'none'
          }}
        >
          {tone === 'busy' && <Spinner className="shrink-0" />}
          <span className="py-1">{text}</span>
          {(undo || action) && (
            <button
              type="button"
              className="shrink-0 rounded-ui px-3 py-1 font-semibold underline-offset-4 hover:underline"
              onClick={() => {
                dismiss(id)
                if (undo) undoLast(id)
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
  const refresh = useRefresh(openFeeds)
  /** The open article, or the one that has the focus in a list. */
  const here = () =>
    route.article ??
    document.activeElement?.closest<HTMLElement>(':is(.row, .story)[data-id]')?.dataset.id
  const article = async () => {
    const id = here()
    if (!id) return undefined
    return queries.fetchQuery({
      queryKey: ['articles.get', { id }],
      queryFn: () => client.call('articles.get', { id }),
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
      if (route.article) noteEditor.set(route.article)
    },
    o: () => sendTo.set(here()),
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
      openChat({ articleId: here() })
    },
    A: () => document.querySelector<HTMLButtonElement>('[data-mark-all]')?.click(),
    r: () => void refresh(),
    z: () => {
      if (!undoLast()) toast(t('Nothing to undo'))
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
