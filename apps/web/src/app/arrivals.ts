import { parseRoute } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import type { Input } from '@flugpost/core'
import { closeLayers, goOnWith, navigate, packOpen, stepBack } from './router.ts'
import { androidShell, shell } from './shell.ts'

/** A website that another app shared with Flugpost. The field for new feeds takes it and looks for a feed. */
export const siteOffer = store<string | undefined>(undefined)

/** A file that another app has opened with this one. Android keeps it until somebody takes it, see Phone.kt. */
export const fileOffer = store(false)

/** A server that wants to be connected, from the code that its settings show. The person still has to agree. */
export const serverOffer = store<{ url: string; token: string } | undefined>(undefined)

/** What a message of the server was about, which this phone may not have yet, and why it did not come. */
export type Told = Input<'push.bring'> & { problem?: Error }
/** The messages that someone has tapped on, see told.ts. */
export const toldOffers = store<readonly Told[]>([])

/** Any website can open "flugpost://connect?url=…&key=…", so nothing happens by itself. */
function readServer(path: string) {
  const values = new URLSearchParams(path.split('?')[1])
  const url = values.get('url') ?? ''
  const token = values.get('key') ?? ''
  return /^https?:\/\//.test(url) && token ? { url, token } : undefined
}

/** Goes where a notification, a link or another app wants to, see Arrival.kt, Arrival.swift and computer.rs. */
export function arrive(path: string): void {
  if (!path) return
  closeLayers()
  // As an own step, so that "Back" leads to Home. While the page loads, a new hash would take the place of the first one.
  if (path.startsWith('#/')) {
    const [place = '', feedId] = path.split('?feed=')
    const route = parseRoute(place)
    if (feedId !== undefined) {
      const articleId = route.article
      const summaryId = route.view === 'summaries' ? route.id : undefined
      toldOffers.set((all) => [...all.slice(-9), { feedId, articleId, summaryId }])
    }
    navigate(route)
  } else if (path.startsWith('add:')) {
    siteOffer.set(path.slice(4))
    navigate({ view: 'feeds', id: 'add' })
  } else if (path === 'file:') {
    fileOffer.set(true)
    navigate({ view: 'feeds' })
  } else if (path.startsWith('flugpost://connect')) {
    serverOffer.set(readServer(path))
    navigate({ view: 'settings', id: 'sync' })
  }
}

/** What is open while nobody uses the app. After that it is old, also when Android makes the window anew. */
const openKey = 'flugpost:open'

function goOn(): void {
  const open = localStorage.getItem(openKey)
  // If it is what ended the app, the next start does not try it again.
  localStorage.removeItem(openKey)
  try {
    goOnWith(open ?? '[]')
  } catch {
    // Another version may have kept it in another way.
  }
}

if (shell) {
  // An iPhone cannot answer at once, so client/desktop.ts asks it.
  if (androidShell) {
    const path = androidShell.takePath()
    // Android has ended the app in the background, and whoever comes back finds what they left.
    if (path === 'again') goOn()
    else arrive(path)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) localStorage.setItem(openKey, packOpen())
      else localStorage.removeItem(openKey)
    })
  }
  // Plugins can call the shell too, so what arrives later comes to this page alone.
  addEventListener('arrival', (event) => {
    // An iPhone keeps the path until somebody has taken it.
    event.preventDefault()
    arrive((event as CustomEvent<string>).detail)
  })
  Object.assign(window, { stepBack })
}
