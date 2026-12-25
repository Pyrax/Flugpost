import { parseRoute } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import { closeLayers, navigate, stepBack } from './router.ts'
import { androidShell, shell } from './shell.ts'

/** A website that another app shared with Flugpost. The field for new feeds takes it and looks for a feed. */
export const siteOffer = store<string | undefined>(undefined)

/** A file that another app has opened with this one. Android keeps it until somebody takes it, see Phone.kt. */
export const fileOffer = store(false)

/** A server that wants to be connected, from the code that its settings show. The person still has to agree. */
export const serverOffer = store<{ url: string; token: string } | undefined>(undefined)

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
  if (path.startsWith('#/')) navigate(parseRoute(path))
  else if (path.startsWith('add:')) {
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

if (shell) {
  // An iPhone cannot answer at once, so client/desktop.ts asks it.
  if (androidShell) arrive(androidShell.takePath())
  // Plugins can call the shell too, so what arrives later comes to this page alone.
  addEventListener('arrival', (event) => {
    // An iPhone keeps the path until somebody has taken it.
    event.preventDefault()
    arrive((event as CustomEvent<string>).detail)
  })
  Object.assign(window, { stepBack })
}
