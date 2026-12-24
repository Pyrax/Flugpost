import { play } from '@flugpost/app/feedback'
import { parseRoute, type Route } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import { createContext, useContext } from 'react'
import { bridge } from './native.ts'
import { photoId, type Rect, rectOf, shipId, wait } from './ui/measure.ts'

export type { Route } from '@flugpost/app/route'

/** Where the photo of an article is on a screen, and the airship of that theme. */
export interface Spots {
  photo?: Rect
  ship?: Rect
}

/** A screen on the pile. Screens below stay alive, so going back finds everything where it was. */
export interface Place extends Route {
  key: number
  /** Where the way into an article began. */
  from?: Spots
}

/** The screen that makes way. It stays below the new one until that has arrived, or leaves above the one below. */
export interface Leaving {
  place: Place
  way: 'under' | 'over'
  /** Where the photo of the article is now, and where it belongs on the screen below. */
  hero?: Rect
  to?: Spots
}

let next = 1
const place = (route: Route, from?: Spots): Place => ({ ...route, key: next++, from })

export const places = store<Place[]>([{ view: 'home', key: 0 }])
export const leaving = store<Leaving | undefined>(undefined)
/** Only takes the screen away that is meant, because another one may have begun to leave since then. */
export const hasLeft = (gone: Leaving) => {
  if (leaving.get() === gone) leaving.set(undefined)
}
/** The key of the last screen that covers everything below it. */
export const arrived = store(0)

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

/** Unread, all and alerts are one screen with a choice at its top, just like bookmarks and notes. */
const familyOf = ({ view }: Route) => (view === 'all' || view === 'alerts' ? 'unread' : view)

const top = () => places.get().at(-1) as Place
export const readRoute = (): Route => top()

const same = (a: Route, b: Route) => a.view === b.view && a.id === b.id && a.article === b.article

/** Loads what a screen shows, so that it arrives complete. Set as soon as the engine is there. */
export const before: { open?: (route: Route) => Promise<unknown> | undefined } = {}
/** Nobody waits longer than this for a screen to open. */
const patience = 180

/** Only the last tap counts while a screen is being prepared. */
let turn = 0

export function navigate(route: Route, { replace = false } = {}): void {
  if (same(route, top())) return
  play(route.article ? 'open' : 'move')
  const mine = ++turn
  const ready = before.open?.(route)?.catch(() => {})
  const spots = route.article && !replace ? spotsOn(top().key, route.article) : undefined
  if (!ready && !spots) {
    show(route, replace)
    return
  }
  void Promise.all([spots, ready && Promise.race([ready, wait(patience)])]).then(([from]) => {
    if (mine === turn) show(route, replace, from)
  })
}

const spotsOn = async (key: number, article: string): Promise<Spots> => {
  const [photo, ship] = await Promise.all([rectOf(photoId(key, article)), rectOf(shipId(key))])
  return { photo, ship }
}

function show(route: Route, replace: boolean, from?: Spots): void {
  const pile = places.get()
  const old = top()
  if (isTab(route)) {
    const [home] = pile as [Place]
    const isSame = isTab(old) && old !== home && familyOf(old) === familyOf(route)
    if (!isSame && old !== home)
      leaving.set({ place: old, way: isTab(old) && route.view !== 'home' ? 'under' : 'over' })
    // The screens of the bar at the bottom begin a new pile above Home.
    places.set([
      home,
      ...(route.view === 'home' ? [] : [isSame ? { ...route, key: old.key } : place(route)]),
    ])
    if (route.view === 'home') arrived.set(home.key)
    return
  }
  if (replace && pile.length > 1) leaving.set({ place: old, way: 'under' })
  places.set([...(replace && pile.length > 1 ? pile.slice(0, -1) : pile), place(route, from)])
}

/** What going back does on a screen that is not on the pile, such as the second one of the first start. */
export const stepBack: { now?: () => void } = {}

export function goBack(): void {
  const pile = places.get()
  const [below, old] = pile.slice(-2)
  if (!below || !old) {
    if (stepBack.now) stepBack.now()
    else bridge().leave()
    return
  }
  const mine = ++turn
  const close = (hero?: Rect, to?: Spots) => {
    if (mine !== turn) return
    leaving.set({ place: old, way: 'over', hero, to })
    places.set(pile.slice(0, -1))
    arrived.set(below.key)
  }
  if (!old.article) {
    close()
    return
  }
  void Promise.all([rectOf(photoId(old.key, 'hero')), spotsOn(below.key, old.article)]).then(
    ([hero, to]) => close(hero, { ...to, ship: to.ship ?? old.from?.ship }),
  )
}

/** A path from a notification, such as "#/alerts/read/12". */
export const openPath = (path: string) => navigate(parseRoute(path))

/** Where a screen lies: one that was opened on top of another has a way back. */
export const PlaceContext = createContext<{ isPushed: boolean; key: number }>({
  isPushed: false,
  key: 0,
})
export const usePlace = () => useContext(PlaceContext)
