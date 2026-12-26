import './style.css'
import { ClientContext, queries } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { toast } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { storageTrouble } from '@flugpost/core/db'
import { QueryClientProvider } from '@tanstack/react-query'
import { type ComponentType, lazy, StrictMode, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.tsx'
import { allowStorage } from './app/kept.ts'
import { renewPage } from './app/parts.tsx'
import { setPlatform, web } from './app/platform.ts'
import { navigate, useRoute } from './app/router.ts'
import { shell } from './app/shell.ts'
import { applyLook, look } from './app/theme.ts'
import { forgetPerson, httpClient, meet, personKey } from './client/http.ts'
import { loadTheme } from './themes/index.ts'
import { Loading, Problem } from './ui/index.tsx'
import './ui/places.ts'
import { Toasts } from './ui/Toasts.tsx'
import { askDoor, Door, type DoorState } from './views/Door.tsx'
import { ForPhone, takeCode } from './views/ForPhone.tsx'
import { isTooOld, TooOld } from './views/TooOld.tsx'

allowStorage('localStorage')
allowStorage('sessionStorage')
applyLook(look.get())
void loadTheme(look.get().theme)

/** The app together with whatever answers its commands. */
const Ready = ({ client }: { client: Client }) => (
  <ClientContext value={client}>
    <App />
  </ClientContext>
)

/** An engine that belongs to this window: the desktop app, the demo, and the page without a server. */
function Local({
  start,
  Broken,
  Wait = Loading,
}: {
  start: () => Promise<Client>
  /** What to show when it does not start. */
  Broken?: ComponentType<{ error: Error }>
  Wait?: ComponentType
}) {
  const [client, setClient] = useState<Client>()
  const [error, setError] = useState<Error>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts once
  useEffect(() => {
    start().then(setClient, (error) => {
      setError(error)
      renewPage(error)
      shell?.ready()
    })
  }, [])
  if (error && Rescue && storageTrouble(error) === 'damaged')
    return (
      <Suspense>
        <Rescue />
      </Suspense>
    )
  if (error && Broken) return <Broken error={error} />
  if (error) return <Problem error={error} retry={() => location.reload()} />
  return client ? <Ready client={client} /> : <Wait />
}

/** Whatever this window holds, such as an open article or the words of a search, was for the person before. */
const startAgain = () => location.replace('./')

// Someone signed out or in as someone else in another window of this browser.
addEventListener('storage', ({ key, oldValue }) => {
  if (key === personKey && oldValue !== null) startAgain()
})

/** The app of a server, with its door in front. */
function Remote() {
  const [door, setDoor] = useState<DoorState | 'offline'>()
  const [client] = useState(() =>
    httpClient('./api', () => setDoor({ fresh: false, needsCode: false, signedIn: false })),
  )
  useEffect(() => {
    askDoor()
      .then(async (state) => {
        if (state.name && (await meet(state.name))) startAgain()
        else setDoor(state)
      })
      .catch(() => setDoor('offline'))
  }, [])
  const { view, id } = useRoute()
  const isIn = typeof door === 'object' && door.signedIn
  // The log of the server still shows the link for the first account, which is there by now. An invitation can have lost
  // its code on the way.
  const isUseless = view === 'setup' || (view === 'invite' && !id)
  useEffect(() => {
    if (isIn && isUseless) navigate({ view: 'home' }, { replace: true })
  }, [isIn, isUseless])
  const isShut = typeof door === 'object' && !door.signedIn
  useEffect(() => {
    if (!isShut) return
    // Someone may have signed in again in another tab, or in a window beside this one.
    const check = () => {
      if (!document.hidden)
        void askDoor().then(
          ({ signedIn }) => signedIn && location.reload(),
          () => {},
        )
    }
    document.addEventListener('visibilitychange', check)
    addEventListener('focus', check)
    return () => {
      document.removeEventListener('visibilitychange', check)
      removeEventListener('focus', check)
    }
  }, [isShut])
  if (!door) return <Loading />
  // Only the server knows what such a link is for.
  if (door === 'offline' && (view === 'setup' || view === 'invite'))
    return (
      <Problem
        error={new Error(t('There is no connection to your server.'))}
        retry={() => location.reload()}
      />
    )
  if (door === 'offline' || (door.signedIn && (view !== 'invite' || isUseless)))
    return <Ready client={client} />
  return (
    <>
      <Door
        state={door}
        onOpen={async () => {
          const state = await askDoor().catch(() => undefined)
          if (!state) return t('There is no connection to your server.')
          if (!state.name)
            return t('Your browser refuses cookies here. Allow them for this page to sign in.')
          queries.clear()
          if (await meet(state.name, true)) startAgain()
          else setDoor(state)
          return undefined
        }}
      />
      <Toasts />
    </>
  )
}

/** Asks for the page and its files once more. The browser still has them, and the worker in sw.js sees them this time. */
function askAgain(): void {
  const files = performance
    .getEntriesByType('resource')
    .map(({ name }) => name)
    .filter((name) => name.includes('/assets/'))
  for (const file of new Set(['./', ...files])) void fetch(file).catch(() => {})
}

/** The first half leaves everything for the desktop and Android app out of what a server delivers. */
const isDesktop = __BUILD__ !== '' && '__TAURI_INTERNALS__' in window
/** The page that needs no server, with the demo in it. */
const isPage = import.meta.env.MODE === 'demo'
const Rescue = isDesktop
  ? lazy(() => import('./views/Rescue.tsx').then((m) => ({ default: m.Rescue })))
  : undefined
const here = isPage ? import('./client/browser/Here.tsx') : undefined

/** What comes after a `Suspense` waits for a third of a second first, however soon it is here. This does not. */
function Page() {
  const [Here, setHere] = useState<ComponentType<{ Local: typeof Local }>>()
  useEffect(() => {
    here?.then(
      (m) => setHere(() => m.Here),
      // React has to know about it, see onUncaughtError below.
      (error) =>
        setHere(() => {
          throw error
        }),
    )
  }, [])
  return Here ? <Here Local={Local} /> : <Loading />
}

if (!isDesktop && !isPage) {
  setPlatform({
    ...web,
    async signOut() {
      const answer = await fetch('./api/logout', { method: 'POST' }).catch(() => undefined)
      if (!answer?.ok) return toast(t('There is no connection to your server.'), { tone: 'error' })
      // The server deletes the address for push when it can no longer be reached, which happens with this.
      await forgetPerson()
      localStorage.removeItem(personKey)
      startAgain()
    },
  })
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    // On the first visit, the page was here before the worker that keeps it for opening without a connection.
    if (!navigator.serviceWorker.controller)
      void navigator.serviceWorker.ready.then(() => setTimeout(askAgain, 2000))
    void navigator.serviceWorker.register('./sw.js').catch(() => {})
  }
}

const phoneCode = isDesktop ? undefined : takeCode()

const root = isTooOld ? (
  <TooOld />
) : phoneCode ? (
  <ForPhone code={phoneCode} />
) : isDesktop ? (
  <Local start={async () => (await import('./client/desktop.ts')).startDesktop()} />
) : here ? (
  <Page />
) : (
  <Remote />
)

createRoot(document.getElementById('root') as HTMLElement, {
  onUncaughtError: (error) => console.error(t('Something went wrong. Try it again.'), error),
}).render(
  <StrictMode>
    <QueryClientProvider client={queries}>{root}</QueryClientProvider>
  </StrictMode>,
)
