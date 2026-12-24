import './style.css'
import { ClientContext, queries } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import type { Client } from '@flugpost/core'
import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App, Toasts } from './app/App.tsx'
import { setPlatform, web } from './app/platform.ts'
import { applyLook, look } from './app/theme.ts'
import { forgetAnswers, httpClient } from './client/http.ts'
import { loadTheme } from './themes/index.ts'
import { Loading, Problem } from './ui/index.tsx'
import { askDoor, Door, type DoorState } from './views/Door.tsx'
import { ForPhone, takeCode } from './views/ForPhone.tsx'

applyLook(look.get())
void loadTheme(look.get().theme)

/** The app together with whatever answers its commands. */
const Ready = ({ client }: { client: Client }) => (
  <ClientContext value={client}>
    <App />
  </ClientContext>
)

/** An engine inside this window: the desktop app and the demo. */
function Local({ start }: { start: () => Promise<Client> }) {
  const [client, setClient] = useState<Client>()
  const [error, setError] = useState<Error>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts once
  useEffect(() => {
    start().then(setClient, setError)
  }, [])
  if (error) return <Problem error={error} />
  return client ? <Ready client={client} /> : <Loading />
}

/** The app of a server, with its door in front. */
/** What was kept for one person, such as marks that still wait for the server, is not for the next one. */
async function meet(client: Client) {
  const { name } = await client.call('accounts.me', {}).catch(() => ({ name: '' }))
  if (localStorage.getItem('flugpost:person') !== name) await forgetAnswers()
  localStorage.setItem('flugpost:person', name ?? '')
}

function Remote() {
  const [door, setDoor] = useState<DoorState | 'offline'>()
  const [client] = useState(() =>
    httpClient('./api', () => {
      setDoor((state) => (typeof state === 'object' ? { ...state, signedIn: false } : state))
    }),
  )
  const look = () => {
    askDoor().then(setDoor, () => setDoor('offline'))
  }
  useEffect(look, [])
  if (!door) return <Loading />
  if (door === 'offline' || (door.signedIn && !location.hash.startsWith('#/invite')))
    return <Ready client={client} />
  return (
    <>
      <Door
        state={door}
        onOpen={async () => {
          queries.clear()
          await meet(client)
          setDoor({ fresh: false, needsCode: false, signedIn: true })
        }}
      />
      <Toasts />
    </>
  )
}

const isDesktop = '__TAURI_INTERNALS__' in window
const isDemo = import.meta.env.MODE === 'demo'

if (!isDesktop && !isDemo) {
  setPlatform({
    ...web,
    async signOut() {
      await fetch('./api/logout', { method: 'POST' })
      await forgetAnswers()
      location.hash = ''
      location.reload()
    },
  })
  if ('serviceWorker' in navigator && import.meta.env.PROD)
    void navigator.serviceWorker.register('./sw.js').catch(() => {})
}

const phoneCode = isDesktop ? undefined : takeCode()

const root = phoneCode ? (
  <ForPhone code={phoneCode} />
) : isDesktop ? (
  <Local start={async () => (await import('./client/desktop.ts')).startDesktop()} />
) : isDemo ? (
  <Local start={async () => (await import('./client/demo/index.ts')).startDemo()} />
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
