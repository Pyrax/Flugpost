import { closeChat, useChatEvents } from '@flugpost/app/chat'
import { prepareData, queries, useClient, useData, useLiveUpdates } from '@flugpost/app/data'
import { editedFolder } from '@flugpost/app/folders'
import { checkHome } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { mailWindow } from '@flugpost/app/mail'
import { ruleAbout } from '@flugpost/app/rule-about'
import { prepareToListen } from '@flugpost/app/speech'
import { useSyncStopped } from '@flugpost/app/sync-stopped'
import { toast } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { Activity, type ReactNode, Suspense, useEffect, useRef, useState } from 'react'
import { AtWindow } from '../mouse/late.tsx'
import { useNewArticleHooks, useNewVersions, useStuck } from '../plugins/news.ts'
import { ArticleMenu } from '../reading/ArticleMenu.tsx'
import { sendTo } from '../reading/open.tsx'
import { Reading } from '../reading/Reading.tsx'
import { SpeechBar } from '../reading/SpeechBar.tsx'
import { Checking } from '../reading/trouble.tsx'
import { loadedTheme, loadTheme } from '../themes/index.ts'
import type { ThemeModule } from '../themes/types.ts'
import { Dialog, Loading, Problem } from '../ui/index.tsx'
import { Toasts } from '../ui/Toasts.tsx'
import { HomeScreen, rememberOpened } from '../views/Home.tsx'
import { useAlerts } from './alerts.ts'
import { fileOffer, serverOffer } from './arrivals.ts'
import { isAsking } from './asking.ts'
import { feedWindow } from './beside.ts'
import { saveToBrowserFolder } from './folder.ts'
import { homeStays } from './glide.ts'
import { useTimeZone } from './journey.ts'
import { useShortcuts } from './keys.ts'
import { ChatPage, ChatPanel, PluginPage, Reader } from './late.tsx'
import { softly, useMoves } from './moves.ts'
import { Tabs, Top } from './Nav.tsx'
import {
  Careful,
  Feeds,
  FeedWindows,
  FolderDialog,
  loadParts,
  MailWindow,
  RuleAboutArticle,
  renewPage,
  SendTo,
  SettingsView,
  Shortcuts,
  Summaries,
  Welcome,
} from './parts.tsx'
import { useSingle } from './platform.ts'
import { prepare, prepareStart } from './prepare.ts'
import {
  isAllFeeds,
  isList,
  leadTo,
  navigate,
  type Route,
  readRoute,
  useFocusOnPage,
  useReturnToPlace,
  useRoute,
} from './router.ts'
import { scenery, useMissingPictures } from './scenery.ts'
import { useShell } from './shell.ts'
import { play, tuneSound } from './sound.ts'
import { applyLook, look, lookOf } from './theme.ts'
import { usePageTitle, useUnseen } from './title.ts'
import { useTold } from './told.ts'
import './voice.ts'
import { drawn } from './wait.ts'

/** Whoever skipped the first screen is not asked again on this device. */
const startedKey = 'flugpost:started'

/** The theme of the settings, once its code and pictures are here. Until then the old one stays. */
function useTheme(): ThemeModule | undefined {
  const { data: settings, isStale } = useData('settings.get')
  const { data: plugins } = useData('plugins.list')
  const now = look.use()
  const [theme, setTheme] = useState(() => loadedTheme(now.theme))
  const shown = useRef(now)
  useMissingPictures(now)
  useEffect(() => {
    // The look of this device is newer than settings that were kept from the last time.
    if (settings && plugins && !isStale)
      look.set((now) => {
        const next = lookOf(settings, plugins)
        return JSON.stringify(next) === JSON.stringify(now) ? now : next
      })
  }, [settings, plugins, isStale])
  useEffect(() => {
    let old = false
    void loadTheme(now.theme).then(
      (next) => {
        if (old) return
        const change = () => {
          // Two changes behind a veil can end in the other order.
          if (old) return
          applyLook(now)
          setTheme(next)
        }
        // At the start there is nothing yet that could change.
        if (now === shown.current) change()
        else softly(change, scenery)
        shown.current = now
      },
      (error) => {
        if (!old && !renewPage(error))
          toast(t('This theme could not be loaded.'), { tone: 'error' })
      },
    )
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
  useLiveUpdates(client, checkHome)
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
  const zone = useTimeZone()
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
            // This page has a field for it already.
            feedWindow.set(undefined)
            // The button had the focus and is gone.
            void drawn().then(() => document.querySelector<HTMLElement>('#main')?.focus())
          }}
          onSync={() => {
            navigate({ view: 'settings', id: 'sync' })
            setSyncing(true)
            feedWindow.set(undefined)
          }}
        />
        <AtWindow />
        <Toasts />
      </Suspense>
    )
  return <Main key={zone} theme={theme} />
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

/** What has a way back of its own needs no header on a phone. */
function aloneOf({ view, id, article }: Route): 'text' | 'page' | undefined {
  if (article || (view === 'summaries' && id)) return 'text'
  return view === 'settings' && id ? 'page' : undefined
}

/** Whether the feeds stand beside it. A phone has a page of its own for them. */
const isReading = ({ view }: Route, isSingle: boolean) =>
  isList(view) || (view === 'feeds' && !isSingle)

/** What kind of page it is, for its styles. */
function kindOf(route: Route, isSingle: boolean): 'reading' | 'article' | 'home' | 'page' {
  const { view, article } = route
  if (isReading(route, isSingle)) return 'reading'
  if (article) return 'article'
  return view === 'home' ? 'home' : 'page'
}

/** What the browser tab is called. A list, an article and the settings say so themselves. */
const titles: Record<string, string> = {
  home: 'Home',
  summaries: 'Summaries',
  feeds: 'Feeds',
  'feeds/discover': 'Discover',
  'feeds/statistics': 'Statistics',
  chat: 'Assistant',
}
function titleOf({ view, id, article }: Route): string | undefined {
  const title = titles[`${view}/${id}`] ?? titles[view]
  return title && !article ? t(title) : undefined
}

function Main({ theme }: { theme: ThemeModule }) {
  const client = useClient()
  const route = useRoute()
  const [help, setHelp] = useState(false)
  useShortcuts(() => setHelp(true))
  useNewArticleHooks()
  useNewVersions()
  useStuck()
  useAlerts()
  useTold()
  useUnseen()
  useSyncStopped(route.view === 'settings', () => leadTo({ view: 'settings', id: 'sync' }))
  useFolderSaving()
  useMoves((route, isReturn) => prepare(client, route, isReturn))
  useMoveSound(route)
  useReturnToPlace(route)
  useFocusOnPage(route)
  const isSingle = useSingle()
  useEffect(() => {
    // The window became wider, and has the feeds beside the lists now.
    if (isAllFeeds(route) && !isSingle) navigate({ view: 'feeds' }, { replace: true })
  }, [route, isSingle])
  useEffect(() => {
    // The first tap is most likely on an article.
    const prepare = () => Promise.all([Reader.prepare(), prepareToListen()])
    void drawn()
      .then(prepare)
      .catch(() => {})
    const timer = setTimeout(() => {
      void loadParts()
      // The settings begin with it, also when they are opened without a connection.
      void prepareData(client, 'accounts.me')
    }, 3000)
    return () => clearTimeout(timer)
  }, [client])
  usePageTitle(titleOf(route))
  const isHome = route.view === 'home' && !route.article
  // Behind an article or another page, Home stays as it is. So whoever comes back finds the same place at once.
  const [hasHome, setHasHome] = useState(isHome)
  const stays = homeStays.use() && route.view === 'home'
  if (isHome && !hasHome) setHasHome(true)
  const { Scene } = theme
  return (
    <div
      className="app"
      data-view={route.view}
      data-kind={kindOf(route, isSingle)}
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
            <Screen route={route} theme={theme} isSingle={isSingle} />
          </Suspense>
        </Careful>
      </main>
      <Tabs route={route} />
      <SpeechBar />
      <Assistant isPage={route.view === 'chat' && !route.article} />
      <ArticleMenu />
      <AtWindow />
      <Windows isSingle={isSingle} />
      <Dialog title={t('Keyboard')} open={help} onClose={() => setHelp(false)} wide>
        <Careful place="keyboard">
          <Suspense fallback={<Loading />}>
            <Shortcuts />
          </Suspense>
        </Careful>
      </Dialog>
      <Toasts />
      <p id="said" role="status" aria-atomic={false} className="sr-only" />
    </div>
  )
}

/** What opens above any page. Each is loaded when somebody asks for it. */
function Windows({ isSingle }: { isSingle: boolean }) {
  const isFeed = Boolean(feedWindow.use())
  const isFile = fileOffer.use() && !isSingle
  // It also asks about a file, and takes the offer for that away at once.
  const [hasFeeds, setHasFeeds] = useState(false)
  if ((isFeed || isFile) && !hasFeeds) setHasFeeds(true)
  const windows = [
    ['feeds', hasFeeds, FeedWindows],
    ['rule', ruleAbout.use(), RuleAboutArticle],
    ['folder', editedFolder.use(), FolderDialog],
    ['mail', mailWindow.use(), MailWindow],
    ['send', sendTo.use(), SendTo],
  ] as const
  return windows.map(
    ([name, isOpen, Window]) =>
      isOpen && (
        <Careful key={name} place={name}>
          <Suspense>
            <Window />
          </Suspense>
        </Careful>
      ),
  )
}

function Screen({
  route,
  theme,
  isSingle,
}: {
  route: Route
  theme: ThemeModule
  isSingle: boolean
}): ReactNode {
  if (isReading(route, isSingle)) return <Reading route={route} hero={theme.Hero} />
  // From Home, a summary or a chat an article opens as a page of its own.
  const { view, id, article } = route
  if (article) {
    if (view === 'home') rememberOpened(article)
    return <Reader id={article} list={{ view, id }} hero={theme.Hero} alone />
  }
  switch (view) {
    case 'summaries':
      return <Summaries id={id} />
    case 'feeds':
      return <Feeds tab={id} />
    case 'chat':
      return <ChatPage />
    case 'settings':
      return <SettingsView id={id} />
    case 'plugin':
      return <PluginPage id={id ?? ''} />
    default:
      return null
  }
}

/** On its own, so that the page does not have to be made again when it comes. */
function Assistant({ isPage }: { isPage: boolean }) {
  const isOpen = isAsking.use()
  // The page of the assistant shows the same chat. The panel closes, so that it does not come back on the next page.
  useEffect(() => {
    if (isPage && isOpen) closeChat()
  }, [isPage, isOpen])
  if (!isOpen || isPage) return null
  return (
    <Careful place="assistant">
      <Suspense>
        <ChatPanel />
      </Suspense>
    </Careful>
  )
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
    // The new page comes first. Two frames later, a browser still counts the tap that allows a sound.
    if (route.article && route.article !== old.article) void drawn().then(() => play('open'))
    else if (route.view !== old.view || route.id !== old.id) void drawn().then(() => play('move'))
  }, [route])
}
