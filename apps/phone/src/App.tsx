import { chatPanel, useChatEvents } from '@flugpost/app/chat'
import {
  prepareArticle,
  prepareList,
  queries,
  useClient,
  useData,
  useLiveUpdates,
} from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { renewHome } from '@flugpost/app/home'
import { t } from '@flugpost/app/language'
import { inputOf } from '@flugpost/app/lists'
import { speech } from '@flugpost/app/speech'
import { useSyncStopped } from '@flugpost/app/sync'
import { dismiss, toasts } from '@flugpost/app/toast'
import { isHeld, type Plugin } from '@flugpost/core'
import { memo, type ReactNode, useEffect, useRef, useState } from 'react'
import { around, isDark, look, lookOf, rootSize, useColors, useMode } from './look.ts'
import { bridge, listen } from './native.ts'
import { offerServer, serverOffer } from './offer.ts'
import { keep, surroundings } from './phone.ts'
import { ArticleList } from './reading/List.tsx'
import { onPicture, Reader } from './reading/Reader.tsx'
import { SpeechBar } from './reading/SpeechBar.tsx'
import {
  arrived,
  before,
  goBack,
  isTab,
  type Leaving,
  leaving,
  navigate,
  openPath,
  type Place,
  PlaceContext,
  places,
  type Route,
} from './router.ts'
import { useTheme } from './themes/index.ts'
import { cx, Problem, Tap } from './ui/index.tsx'
import { closeSheet, hasSheet, Sheets, useHasSheet } from './ui/sheet.tsx'
import { Chat } from './views/Chat.tsx'
import { Discover, FollowSource } from './views/Discover.tsx'
import { EditFeed, EditFolder } from './views/EditFeed.tsx'
import { Feeds } from './views/Feeds.tsx'
import { Home } from './views/Home.tsx'
import { Search } from './views/Search.tsx'
import { Settings } from './views/Settings.tsx'
import { Statistics } from './views/Statistics.tsx'
import { Summaries } from './views/Summaries.tsx'
import { Welcome } from './views/Welcome.tsx'

export function App({ children }: { children?: ReactNode }) {
  const { theme, palette, textSize } = look.use()
  const mode = useMode()
  const { still } = around.use()
  const { ink, onScene, bg } = useColors()
  // An article begins with its panel, every other screen with the picture of the theme.
  const isArticle = Boolean(places.use().at(-1)?.article)
  const isOnPicture = onPicture.use()
  // The airship above an article is dark by day and by night.
  const above = !isOnPicture && isDark(isArticle ? ink : onScene)
  const below = isDark(ink)
  useEffect(() => bridge().bars(above, below, bg), [above, below, bg])
  return (
    <page
      className={cx('app bg-bg', `${palette ?? theme}-${mode}`, still && 'still')}
      style={{ fontSize: `${rootSize(textSize)}px` }}
    >
      {children}
    </page>
  )
}

/** Whoever skipped the first screen is not asked again. */
const startedKey = 'flugpost:started'

/** Before the engine is there: the picture of the theme, so that nothing flashes. */
export function Start() {
  const { Scene } = useTheme()
  return (
    <view className="relative h-full overflow-hidden">
      <Scene />
    </view>
  )
}

export function Main() {
  const client = useClient()
  useLiveUpdates(client)
  useChatEvents()
  useSurroundings()
  useLook()
  useTimeZone()
  useAlerts()
  useSyncStopped(places.use().at(-1)?.view === 'settings', () =>
    navigate({ view: 'settings', id: 'sync' }),
  )
  useChatScreen()
  usePreparation()
  const { data: feeds, error } = useData('feeds.list')
  // Someone without feeds sees the welcome screen until they are done there, also after they added the first one.
  const [welcoming, setWelcoming] = useState<boolean>()
  // The way to a server lies over the first screen, so that going back leads there again.
  const [syncing, setSyncing] = useState(false)
  const isAtHome = places.use().length === 1
  useEffect(() => {
    if (!syncing || !isAtHome) return
    setSyncing(false)
    if (feeds?.feeds.length) setWelcoming(false)
  }, [syncing, isAtHome, feeds])
  const offer = serverOffer.use()
  useEffect(() => {
    if (feeds && welcoming === undefined)
      setWelcoming(feeds.feeds.length === 0 && keep.read(startedKey) !== 'yes')
  }, [feeds, welcoming])
  const isReady = Boolean(error) || welcoming !== undefined
  useEffect(() => {
    if (isReady) bridge().ready()
  }, [isReady])
  useEffect(() => {
    if (welcoming === false) openStartPath()
    // Someone who comes from their server has feeds already.
    else if (welcoming && (offer || surroundings().path.startsWith('flugpost:')))
      setWelcoming(false)
  }, [welcoming, offer])

  if (error && !feeds)
    return (
      <view className="h-full bg-panel">
        <Problem error={error} retry={() => void queries.refetchQueries()} />
      </view>
    )
  if (welcoming === undefined) return <Start />
  return (
    <view className="relative h-full overflow-hidden">
      {welcoming ? (
        <Welcome
          onDone={() => {
            keep.write(startedKey, 'yes')
            setWelcoming(false)
          }}
          onSync={() => {
            navigate({ view: 'settings', id: 'sync' })
            setSyncing(true)
          }}
        />
      ) : null}
      {!welcoming || syncing ? (
        <view className="absolute inset-0">
          <Screens />
        </view>
      ) : null}
      <Toasts />
      <Sheets />
    </view>
  )
}

/**
 * All open screens lie on each other. The one below stays to be seen until the new one covers it, and one that closes
 * is the same one that was open, so that nothing flashes on the way.
 */
function Screens() {
  const pile = places.use()
  const gone = leaving.use()
  const covers = arrived.use()
  const { insets, still } = around.use()
  const top = pile.at(-1) as Place
  const old = gone && !pile.some(({ key }) => key === gone.place.key) ? gone : undefined
  const layers = [...pile]
  if (old) layers.splice(old.way === 'over' ? layers.length : layers.length - 1, 0, old.place)
  const isCovered = covers === top.key

  // A screen tells when its movement is over. By the clock, a slow phone would hide the old screen before it has even
  // begun to draw the new one. The long times here are only for the case that nobody tells anything.
  useEffect(() => {
    if (isCovered) return
    const timer = setTimeout(() => arrived.set(top.key), still ? 0 : patience)
    return () => clearTimeout(timer)
  }, [isCovered, top.key, still])
  useEffect(() => {
    if (!gone || (gone.way === 'under' && !isCovered)) return
    const isInstant = still || gone.way === 'under'
    const timer = setTimeout(() => leaving.set(undefined), isInstant ? 0 : patience)
    return () => clearTimeout(timer)
  }, [gone, isCovered, still])

  const show = (place: Place) => {
    const isLeaving = place === old?.place
    const isOver = isLeaving && old?.way === 'over'
    const isPushed = !isTab(place)
    const isTop = place === top
    const movement = place.article
      ? undefined
      : isOver
        ? isPushed
          ? 'go'
          : 'vanish'
        : isPushed
          ? 'come'
          : place.view !== 'home' && 'appear'
    return (
      <view
        key={String(place.key)}
        className={cx('absolute top-0 right-0 left-0', movement)}
        style={{
          bottom: isPushed ? '0px' : `${tabsHeight + insets.bottom}px`,
          visibility: isTop || isLeaving || !isCovered ? 'visible' : 'hidden',
        }}
        accessibility-elements-hidden={!isTop}
        event-through={isLeaving}
        bindanimationend={({ target, currentTarget }) => {
          if (!movement || target.uid !== currentTarget.uid) return
          if (isOver) leaving.set(undefined)
          else if (isTop) arrived.set(place.key)
        }}
      >
        <PlaceContext value={contextOf(place.key, isPushed)}>
          <Screen place={place} leaving={isOver ? old : undefined} />
        </PlaceContext>
      </view>
    )
  }
  const lastTab = layers.findLast(isTab) ?? top
  return (
    <view className="relative h-full">
      {layers.filter(isTab).map(show)}
      <view
        key="tabs"
        className="absolute right-0 bottom-0 left-0"
        style={{ visibility: isTab(top) || !isCovered || old ? 'visible' : 'hidden' }}
      >
        <Tabs route={isTab(top) ? top : lastTab} />
      </view>
      {layers.filter((place) => !isTab(place)).map(show)}
      {/* Three buttons need a quiet ground. The thin line for gestures does not. */}
      {!isTab(top) && insets.bottom > 30 ? (
        <view
          key="ground"
          className="absolute right-0 bottom-0 left-0 bg-panel"
          style={{ height: `${insets.bottom}px`, opacity: 0.9 }}
          user-interaction-enabled={false}
        />
      ) : null}
    </view>
  )
}

const patience = 10_000

/** One object for each screen, so that nothing in it is drawn again without need. */
const contexts = new Map<number, { isPushed: boolean; key: number }>()
function contextOf(key: number, isPushed: boolean) {
  const known = contexts.get(key)
  if (known) return known
  const context = { isPushed, key }
  contexts.set(key, context)
  return context
}

const Screen = memo(function Screen({
  place,
  leaving,
}: {
  place: Place
  leaving: Leaving | undefined
}): ReactNode {
  if (place.article) return <Reader place={place} leaving={leaving} />
  switch (place.view) {
    case 'home':
      return <Home />
    case 'search':
      return <Search />
    case 'summaries':
      return <Summaries id={place.id} />
    case 'feeds':
      return <FeedsScreen id={place.id} />
    case 'chat':
      return <Chat />
    case 'settings':
      return <Settings id={place.id} />
    default:
      return <ArticleList route={place} />
  }
})

/** "discover", "discover https://…", "source youtube", "statistics", "edit …" and "folder …" are screens of their own. */
function FeedsScreen({ id = '' }: { id?: string }) {
  const [name, rest] = id.split(' ')
  switch (name) {
    case 'discover':
      return <Discover address={rest} />
    case 'source':
      return <FollowSource id={rest ?? ''} />
    case 'statistics':
      return <Statistics />
    case 'edit':
      return <EditFeed id={rest ?? ''} />
    case 'folder':
      return <EditFolder id={rest} />
    default:
      return <Feeds />
  }
}

/** Without the room that Android needs below it. */
const tabsHeight = 57

function Tabs({ route }: { route: Route }) {
  const { insets } = around.use()
  const { data } = useData('home.get')
  const tabs: { label: string; view: Route['view']; on: Route['view'][]; dot?: boolean }[] = [
    { label: t('Home'), view: 'home', on: ['home'] },
    {
      label: t('Unread'),
      view: 'unread',
      on: ['unread', 'all', 'alerts'],
      dot: Boolean(data?.fresh),
    },
    { label: t('Bookmarks'), view: 'bookmarks', on: ['bookmarks'] },
    { label: t('Summaries'), view: 'summaries', on: ['summaries'] },
    { label: t('Feeds'), view: 'feeds', on: ['feeds'] },
  ]
  return (
    <view
      className="flex flex-row border-line border-t bg-panel px-1"
      style={{ paddingBottom: `${insets.bottom}px` }}
    >
      {tabs.map(({ label, view, on, dot }) => {
        const active = on.includes(route.view)
        return (
          <Tap
            key={view}
            chosen={active}
            onTap={() => navigate({ view })}
            className="flex h-14 flex-auto flex-row items-center justify-center"
          >
            <text
              className={cx('text-xs', active ? 'font-strong text-accent' : 'text-muted')}
              text-maxline="1"
            >
              {label}
            </text>
            {dot && !active ? (
              <view
                className="mb-2 ml-0.5 rounded-full bg-accent"
                style={{ width: '5px', height: '5px' }}
              />
            ) : null}
          </Tap>
        )
      })}
    </view>
  )
}

/** Short news and the text that is being read out lie above the bar at the bottom, or at the top beside a sheet. */
function Toasts() {
  const list = toasts.use()
  const isReading = Boolean(speech.use())
  const isAbove = useHasSheet()
  const { insets } = around.use()
  if (list.length === 0 && !isReading) return null
  return (
    <view
      className="absolute right-3 left-3 flex flex-col gap-2"
      style={{
        ...(isAbove ? { top: `${insets.top + 12}px` } : { bottom: `${insets.bottom + 68}px` }),
        zIndex: 50,
      }}
      event-through={true}
    >
      {list.map(({ id, text, tone, undo, action }) => (
        <view
          key={String(id)}
          className={cx(
            'appear flex flex-row items-center rounded-lg pl-4',
            tone === 'error' ? 'bg-alert' : 'bg-ink',
          )}
          style={{ minHeight: '50px' }}
        >
          <text className="min-w-0 flex-1 py-2.5 text-bg text-sm leading-snug">{text}</text>
          {undo || action ? (
            <Tap
              onTap={() => {
                dismiss(id)
                undo?.()
                action?.run()
              }}
              className="px-4 py-3"
            >
              <text className="font-strong text-bg text-sm underline">
                {undo ? t('Undo') : (action?.label ?? '')}
              </text>
            </Tap>
          ) : (
            <view className="w-4" />
          )}
        </view>
      ))}
      <SpeechBar />
    </view>
  )
}

/** The way back: first the sheet, then the screen, then the app itself. */
function useSurroundings() {
  useEffect(() => {
    // Android often tells the size of its bars before anyone listens.
    around.set(surroundings())
    const stops = [
      listen('surroundings', () => around.set(surroundings())),
      listen('back', () => (hasSheet() ? closeSheet() : goBack())),
      listen('open', (path: string) => open(path)),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])
}

/** Loads an article or a list before its screen opens. Then nothing has to change on it right after. */
function usePreparation() {
  const client = useClient()
  useEffect(() => {
    before.open = (route) => {
      if (route.article) return prepareArticle(client, route.article)
      if (route.view === 'home') return renewHome(client)
      if (route.view === 'unread' || route.view === 'all' || route.view === 'alerts')
        return prepareList(client, inputOf(route))
      return route.view === 'bookmarks' ? prepareList(client, inputOf(route)) : undefined
    }
    // Whoever comes back after a while wants to see what is new, and not what was new then.
    let left = Date.now()
    const stops = [
      listen('pause', () => {
        left = Date.now()
      }),
      listen('resume', () => {
        if (Date.now() - left < 5 * minute) return
        void client.call('home.visit', {}).catch(() => {})
        void renewHome(client).catch(() => {})
      }),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [client])
}
const minute = 60_000

let hasStarted = false
function openStartPath() {
  if (hasStarted) return
  hasStarted = true
  const { path } = surroundings()
  if (path) open(path)
}

/** A path inside the app, "add:" and the address of a website that was shared with it, or a server to connect. */
function open(path: string) {
  if (offerServer(path)) return navigate({ view: 'settings', id: 'sync server' })
  if (path.startsWith('add:')) navigate({ view: 'feeds', id: `discover ${path.slice(4)}` })
  else openPath(path)
}

function useLook() {
  const { data: settings } = useData('settings.get')
  const { data: plugins } = useData('plugins.list')
  useEffect(() => {
    if (!settings || !plugins) return
    const next = lookOf(settings, plugins as Plugin[])
    if (JSON.stringify(next) !== JSON.stringify(look.get())) look.set(next)
  }, [settings, plugins])
}

/** Quiet hours and daily summaries need to know when it is night here. */
function useTimeZone() {
  const client = useClient()
  const { data: settings } = useData('settings.get')
  const zone = settings?.timeZone
  const here = around.use().timeZone
  useEffect(() => {
    if (zone && zone !== here)
      void client.call('settings.update', { timeZone: here }).catch(() => {})
  }, [client, zone, here])
}

/** A sound for alerts that arrive while someone looks at the app. Notifications are for the time after that. */
function useAlerts() {
  const { data: notices } = useData('notices.list', { status: 'new' })
  const { data: settings } = useData('settings.get')
  const seen = useRef<Set<string>>(undefined)
  const client = useClient()
  const { view } = places.use().at(-1) as Place
  useEffect(() => {
    if (!notices || !settings) return
    const { notifications, timeZone } = settings
    const known = seen.current
    seen.current = new Set(notices.map(({ id }) => id))
    const fresh = notices.filter(
      ({ id, kind }) =>
        known && !known.has(id) && !isHeld(notifications, timeZone, Date.now(), kind),
    )
    if (fresh.length > 0) play(fresh.some(({ kind }) => kind === 'alert') ? 'alert' : 'news')
  }, [notices, settings])
  useEffect(() => {
    if (view === 'alerts' && notices?.length) void client.call('notices.see', {}).catch(() => {})
  }, [view, notices, client])
}

/** Every part of the app opens the assistant the same way. On a phone it is a screen of its own. */
function useChatScreen() {
  const { open } = chatPanel.use()
  useEffect(() => {
    if (!open) return
    chatPanel.set((panel) => ({ ...panel, open: false }))
    navigate({ view: 'chat' })
  }, [open])
}
