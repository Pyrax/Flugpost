import { store } from '@flugpost/app/store'
import { navigate } from './router.ts'
import { shell } from './shell.ts'

/** A website that another app shared with Flugpost. The field for new feeds takes it and looks for a feed. */
export const siteOffer = store<string | undefined>(undefined)

/** A server that wants to be connected, from the code that its settings show. The person still has to agree. */
export const serverOffer = store<{ url: string; token: string } | undefined>(undefined)

/** Any website can open "flugpost://connect?url=…&key=…", so nothing happens by itself. */
function readServer(path: string) {
  const values = new URLSearchParams(path.split('?')[1])
  const url = values.get('url') ?? ''
  const token = values.get('key') ?? ''
  return /^https?:\/\//.test(url) && token ? { url, token } : undefined
}

/** Goes where a notification, a link or another app wants to, see Arrival.kt in apps/desktop. */
function arrive(path: string): void {
  if (path.startsWith('#/')) location.hash = path
  else if (path.startsWith('add:')) {
    siteOffer.set(path.slice(4))
    navigate({ view: 'feeds', id: 'add' })
  } else if (path.startsWith('flugpost://connect')) {
    serverOffer.set(readServer(path))
    navigate({ view: 'settings', id: 'sync' })
  }
}

if (shell) {
  const { takePath } = shell
  const look = () => arrive(takePath.call(shell))
  look()
  addEventListener('arrival', look)
}
