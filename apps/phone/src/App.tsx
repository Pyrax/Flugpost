import { chatPanel, useChatEvents } from '@flugpost/app/chat'
import { queries, useClient, useData, useLiveUpdates } from '@flugpost/app/data'
import { play } from '@flugpost/app/feedback'
import { t } from '@flugpost/app/language'
import { speech } from '@flugpost/app/speech'
import { dismiss, toasts } from '@flugpost/app/toast'
import { isHeld, type Plugin } from '@flugpost/core'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { around, isDark, look, lookOf, rootSize, useColors, useMode } from './look.ts'
import { bridge, listen } from './native.ts'
import { offerServer, serverOffer } from './offer.ts'
import { keep, surroundings } from './phone.ts'
import { ArticleList } from './reading/List.tsx'
import { Reader } from './reading/Reader.tsx'
import { SpeechBar } from './reading/SpeechBar.tsx'
import {
  goBack,
  isTab,
  navigate,
  openPath,
  type Place,
  PlaceContext,
  places,
  type Route,
} from './router.ts'
import { useTheme } from './themes/index.ts'
import { cx, Problem, Tap } from './ui/index.tsx'
import { closeSheet, hasSheet, Sheets } from './ui/sheet.tsx'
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
  const above = isDark(isArticle ? ink : onScene)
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
  useChatScreen()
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

/** All open screens lie on each other. One that closes moves away before it is gone. */
function Screens() {
  const pile = places.use()
  const [leaving, setLeaving] = useState<Place>()
  const before = useRef(pile)
  useEffect(() => {
    const old = before.current
    before.current = pile
    const gone = old.at(-1)
    if (!gone || old.length <= pile.length || isTab(gone)) return
    setLeaving(gone)
    const timer = setTimeout(() => setLeaving(undefined), 190)
    return () => clearTimeout(timer)
  }, [pile])
  const { insets } = around.use()
  const top = pile.at(-1) as Place
  const hasTabs = isTab(top)
  return (
    <view className="flex h-full flex-col">
      <view className="relative min-h-0 flex-1">
        {pile.map((place, index) => {
          const isPushed = !isTab(place)
          return (
            <view
              key={String(place.key)}
              className={cx('absolute inset-0', isPushed ? 'come' : index > 0 && 'appear')}
              style={{ visibility: index >= pile.length - 1 || leaving ? 'visible' : 'hidden' }}
              accessibility-elements-hidden={index < pile.length - 1}
            >
              <PlaceContext value={{ isPushed }}>
                <Screen route={place} />
              </PlaceContext>
            </view>
          )
        })}
        {leaving ? (
          <view key={`leaving ${leaving.key}`} className="go absolute inset-0" event-through={true}>
            <PlaceContext value={{ isPushed: true }}>
              <Screen route={leaving} />
            </PlaceContext>
          </view>
        ) : null}
        {/* Three buttons need a quiet ground. The thin line for gestures does not. */}
        {!hasTabs && insets.bottom > 30 ? (
          <view
            className="absolute right-0 bottom-0 left-0 bg-panel"
            style={{ height: `${insets.bottom}px`, opacity: 0.9 }}
            user-interaction-enabled={false}
          />
        ) : null}
      </view>
      {hasTabs ? <Tabs route={top} /> : null}
    </view>
  )
}

function Screen({ route }: { route: Route }): ReactNode {
  if (route.article) return <Reader route={route} />
  switch (route.view) {
    case 'home':
      return <Home />
    case 'search':
      return <Search />
    case 'summaries':
      return <Summaries id={route.id} />
    case 'feeds':
      return <FeedsScreen id={route.id} />
    case 'chat':
      return <Chat />
    case 'settings':
      return <Settings id={route.id} />
    default:
      return <ArticleList route={route} />
  }
}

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

/** What lies above the bar at the bottom: short news, and the text that is being read out. */
function Toasts() {
  const list = toasts.use()
  const isReading = Boolean(speech.use())
  const { insets } = around.use()
  if (list.length === 0 && !isReading) return null
  return (
    <view
      className="absolute right-3 left-3 flex flex-col gap-2"
      style={{ bottom: `${insets.bottom + 68}px`, zIndex: 50 }}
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
