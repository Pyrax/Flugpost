import { parseRoute, pathOf, type Route } from '@flugpost/app/route'
import { useSyncExternalStore } from 'react'

export { pathOf, type Route, type View } from '@flugpost/app/route'

const listeners = new Set<() => void>()
let current = parseRoute(location.hash)
let steps = 0

const update = () => {
  current = parseRoute(location.hash)
  for (const listener of listeners) listener()
}
addEventListener('hashchange', update)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useRoute = (): Route => useSyncExternalStore(subscribe, () => current)
export const readRoute = () => current

export function navigate(route: Route, { replace = false } = {}): void {
  const path = pathOf(route)
  if (path === location.hash) return
  if (replace) {
    history.replaceState(history.state, '', path)
    update()
  } else {
    steps++
    location.hash = path
  }
}

/** Goes back when there is something to go back to, and otherwise to the given place. */
export function goBack(fallback: Route): void {
  if (steps > 0) {
    steps--
    history.back()
  } else navigate(fallback, { replace: true })
}
