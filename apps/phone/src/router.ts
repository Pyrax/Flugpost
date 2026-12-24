import { play } from '@flugpost/app/feedback'
import { parseRoute, type Route } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import { createContext, useContext } from 'react'
import { bridge } from './native.ts'

export type { Route } from '@flugpost/app/route'

/** A screen on the pile. Screens below stay alive, so going back finds everything where it was. */
export interface Place extends Route {
  key: number
}

let next = 1
const place = (route: Route): Place => ({ ...route, key: next++ })

export const places = store<Place[]>([{ view: 'home', key: 0 }])

const tabs = new Set<Route['view']>([
  'home',
  'unread',
  'all',
  'alerts',
  'bookmarks',
  'summaries',
  'feeds',
])
export const isTab = ({ view, id, article }: Route) =>
  tabs.has(view) && (!id || view === 'bookmarks') && !article

const top = () => places.get().at(-1) as Place
export const readRoute = (): Route => top()

const same = (a: Route, b: Route) => a.view === b.view && a.id === b.id && a.article === b.article

export function navigate(route: Route, { replace = false } = {}): void {
  if (same(route, top())) return
  play(route.article ? 'open' : 'move')
  // The screens of the bar at the bottom begin a new pile above Home.
  if (isTab(route))
    places.set(([home]) => [home as Place, ...(route.view === 'home' ? [] : [place(route)])])
  else
    places.set((pile) => [...(replace && pile.length > 1 ? pile.slice(0, -1) : pile), place(route)])
}

/** What going back does on a screen that is not on the pile, such as the second one of the first start. */
export const stepBack = store<(() => void) | undefined>(undefined)

export function goBack(): void {
  const pile = places.get()
  const step = stepBack.get()
  if (pile.length > 1) places.set(pile.slice(0, -1))
  else if (step) step()
  else bridge().leave()
}

/** A path from a notification, such as "#/alerts/read/12". */
export const openPath = (path: string) => navigate(parseRoute(path))

/** Where a screen lies: one that was opened on top of another has a way back. */
export const PlaceContext = createContext<{ isPushed: boolean }>({ isPushed: false })
export const usePlace = () => useContext(PlaceContext)
