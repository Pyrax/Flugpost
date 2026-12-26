import { parseRoute, pathOf, type Route } from '@flugpost/app/route'
import { visitGap } from '@flugpost/core'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { feedWindow, showFeeds } from './beside.ts'
import { isSingle, smooth } from './platform.ts'
import { boxOf, bringBack, type FirstRow, type Part, partAt, rowOf, whereNow } from './scroll.ts'

export { parseRoute, pathOf, type Route } from '@flugpost/app/route'

/** What the browser keeps with every entry of its history, also when the page is loaded again. */
interface Entry {
  step: number
  /** Such an entry only exists so that the back button closes something on top of a page. This is the step of that page. */
  page?: number
  /** The address of the page before it. */
  from?: string
}

/** Lists of what came in. On a phone they are a part of Home, see Filters.tsx. Elsewhere they are what Feeds shows. */
const incoming = new Set<Route['view']>(['unread', 'all', 'feed', 'folder', 'alerts'])
export const isIncoming = (view: Route['view']) => incoming.has(view)
export const isHome = (view: Route['view']) => view === 'home' || isIncoming(view)
/** Everything that shows as a list, with the open article beside it. */
export const isList = (view: Route['view']) =>
  isIncoming(view) || view === 'bookmarks' || view === 'search'

/** Beside the lists, the feeds have no page of their own, except for these. */
const besides = new Set(['discover', 'statistics'])
export const isAllFeeds = ({ view, id = '' }: Route) => view === 'feeds' && !besides.has(id)

const listeners = new Set<() => void>()
/** Undefined for a page that is new, and not loaded again. */
const oldEntry = readEntry()
let entry: Entry = oldEntry ?? { step: 0 }
history.replaceState(entry, '')
/** Whether the person came here with the back or forward button, and not to something new. */
let isReturn = false
let current: Route = { view: 'unread' }
let address = ''
current = readAddress()
/** What lies on top of a page belongs to the place of that page. */
const placeOf = ({ step, page = step }: Entry) => page
/** What is on the screen. It follows as soon as the next page is ready. Nothing leads back to one that is gone. */
let seen: { route: Route; place: number; isGone?: boolean } = {
  route: current,
  place: placeOf(entry),
}

const isFrontPage = ({ view, article }: Route) => view === 'home' && !article
/** Someone fell asleep over an article, for example. In the morning, the page behind it is the one of yesterday. */
let isHomeOld = false
let leftAt = Date.now()
document.addEventListener('visibilitychange', () => {
  if (document.hidden) leftAt = Date.now()
  else if (Date.now() - leftAt > visitGap) isHomeOld = !isFrontPage(current)
})

function readEntry(): Entry | undefined {
  const state = history.state as Partial<Entry> | null
  return typeof state?.step === 'number' ? (state as Entry) : undefined
}

/** What leads to the page of all feeds shows them beside a list instead, where there is room for both. */
function placeFor(route: Route): Route {
  if (!isAllFeeds(route) || isSingle()) return route
  if (route.id !== 'add') {
    showFeeds()
    return { view: 'unread' }
  }
  // The window for a new feed lies on top of any page.
  feedWindow.set('add')
  return isAllFeeds(current) ? { view: 'unread' } : current
}

function readAddress(): Route {
  const route = parseRoute(location.hash)
  // The way back leads to the lists, and opens nothing above them.
  const isBack = isReturn && isAllFeeds(route) && !isSingle()
  const place = isBack ? listsHome() : placeFor(route)
  if (place !== route) history.replaceState(history.state, '', pathOf(place))
  address = location.hash
  return place
}

const show = () => {
  seen = { route: current, place: placeOf(entry) }
  for (const listener of listeners) listener()
}

type Mover = (before: Route, after: Route, show: () => void) => void
let mover: Mover | undefined
/** Shows the next page when it is ready, and turns the way there into a movement. */
export const setMover = (next: Mover | undefined) => {
  mover = next
}

const update = (hasMoved = false, goesOn?: GoesOn) => {
  if (address === location.hash) return
  keepRow()
  keepPage()
  const before = current
  current = readAddress()
  const isNewVisit = isHomeOld && isFrontPage(current)
  if (isFrontPage(current)) isHomeOld = false
  if (isNewVisit) isReturn = false
  else isReturn ||= goOn(goesOn)
  if (!isReturn) startPlaces(before, current)
  if (mover && !hasMoved) mover(seen.route, current, show)
  else show()
}

/** What to do once a closed layer has given up its entry, see navigate. */
let afterwards: (() => void) | undefined

/** Called for links and for the buttons of the browser. */
const arrive = (event: PopStateEvent | HashChangeEvent) => {
  // Some browsers move the page themselves while a finger swipes back.
  const hasMoved = 'hasUAVisualTransition' in event && event.hasUAVisualTransition
  const to = readEntry()
  const from = entry
  if (!to) {
    // Somebody followed a link, so this entry is new. It may come from a message above the assistant, which would cover
    // the page.
    closeLayers(isInTheWay)
    entry = { step: from.step + 1, from: pathOf(current) }
    history.replaceState(entry, '')
    isReturn = false
    return update(hasMoved, 'far')
  }
  if (to.step === from.step) return
  entry = to
  if (afterwards) {
    const go = afterwards
    afterwards = undefined
    return go()
  }
  // Closing something on top of a page is no way back to it. Home would keep still, also right after the first start.
  if (address !== location.hash) isReturn = true
  let closed = false
  for (let top = layers.at(-1); top && top.step > to.step; top = layers.at(-1)) {
    layers.pop()
    top.close()
    closed = true
  }
  // What was on top is closed already, or two tabs of a page took the place of others. Nobody would see that something
  // happened. But the first entry is where the app is left.
  const isSame = !closed && to.step === from.step - 1 && address === location.hash
  if (isSame && (from.page !== undefined || to.step > 0)) return history.back()
  update(hasMoved)
}
addEventListener('popstate', arrive)
addEventListener('hashchange', arrive)

/** A link to the page that is open already leads back to its top. */
addEventListener('click', (event) => {
  const { target, defaultPrevented, ctrlKey, metaKey, shiftKey } = event
  const link = target instanceof Element && target.closest('a')
  if (!link || defaultPrevented || link.getAttribute('href') !== pathOf(current)) return
  if (!ctrlKey && !metaKey && !shiftKey) event.preventDefault()
  // From the assistant, it leads back to the line that someone was reading.
  if (current.article && link.closest('.chat-panel')) return
  for (const box of document.querySelectorAll('.home, .page, .pane-scroll')) {
    if (box.contains(link) || !box.checkVisibility()) continue
    // From far below, only the end of the way is a movement, or it would take more than a second.
    if (box.scrollTop > 2 * box.clientHeight) box.scrollTop = box.clientHeight
    box.scrollTo({ top: 0, behavior: smooth() })
  }
})

/** From one article of a list to the next, the way back still leads to the list. */
addEventListener('click', (event) => {
  const { target, defaultPrevented, ctrlKey, metaKey, shiftKey } = event
  const row = target instanceof Element && target.closest('.row')
  if (!row || !current.article || defaultPrevented || ctrlKey || metaKey || shiftKey) return
  event.preventDefault()
  closeLayers()
  navigate(parseRoute(row.getAttribute('href') ?? ''), { replace: true })
})

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useRoute = (): Route => useSyncExternalStore(subscribe, () => seen.route)
export const readRoute = () => current
export const cameBack = () => isReturn

/** Where the lists are: on a phone in Home. */
const listsHome = (): Route => ({ view: isSingle() ? 'home' : 'unread' })

/** Nothing leads back to the page of a feed or folder that is gone. */
export const forgetPage = (id: string) => {
  for (const [part, { route }] of lastIn) if (route.id === id) lastIn.delete(part)
  if (seen.route.id === id) seen = { ...seen, isGone: true }
}

/** After a feed or folder is gone, its page is not the right place any more. A feed that moved is another one, `next`. */
export const leavePage = (id: string, next = listsHome()) => {
  forgetPage(id)
  if (current.id !== id) return
  // The feeds may lie above their list, and their entry is not the one to replace.
  uncover()
  navigate(next, { replace: true })
}

interface Way {
  replace?: boolean
  goesOn?: GoesOn
}

export function navigate(to: Route, { replace, goesOn }: Way = {}): void {
  const route = placeFor(to)
  const path = pathOf(route)
  // Home has two addresses: at the start of the app it has none.
  if (path === pathOf(current)) return
  // A menu or a question that was closed has left its entry above the page. That page is the one to replace, or the back
  // button would lead to a summary that was deleted.
  const { page } = entry
  if (replace && page !== undefined && layers.every(({ step }) => step <= page)) {
    afterwards = () => navigate(route, { replace, goesOn })
    history.go(page - entry.step)
    return
  }
  isReturn = false
  if (replace) {
    entry = { step: entry.step, from: entry.from }
    history.replaceState(entry, '', path)
  } else push(path)
  update(false, goesOn)
}

function push(path: string): void {
  entry = { step: entry.step + 1, from: pathOf(parseRoute(location.hash)) }
  history.pushState(entry, '', path)
}

/** Goes back when there is something to go back to, and otherwise to the given place. */
export function goBack(fallback: Route): void {
  // The menu with this action would be what it goes back from.
  closeLayers()
  if (placeOf(entry) > 0) history.back()
  else navigate(fallback, { replace: true })
}

interface Layer {
  step: number
  close: () => void
  staysWithLinks: boolean
}
let layers: Layer[] = []

/**
 * Closes what lies on top of the page, for someone who comes from outside and wants to see a page. An assistant beside
 * the page was there before it, and stays.
 */
export function closeLayers(
  isMeant: (layer: Layer) => boolean = ({ step }) => step > placeOf(entry),
): void {
  const closing = layers.filter(isMeant)
  layers = layers.filter((layer) => !closing.includes(layer))
  for (const { close } of closing) close()
}

/** A link leads to a page, so nothing may lie on top of that. An assistant beside the page stays. */
const isInTheWay = ({ staysWithLinks }: Layer) => !staysWithLinks

/** Closes what covers the page, and says whether there was something. */
export function uncover(): boolean {
  const isCovered = layers.some(isInTheWay)
  closeLayers(isInTheWay)
  return isCovered
}

/** For a key, and for a button in a message, which shows above everything else. */
export function leadTo(route: Route, way?: Way): void {
  closeLayers(isInTheWay)
  navigate(route, way)
}

/**
 * For the names of the pages at the top and at the bottom: leads to what someone left there, which may be an article.
 * From inside of a page it leads out to its list. Feeds, and Home on a phone, stand for every list that was open there.
 */
export function switchTo(to: Route, isForAll = false): void {
  closeLayers(isInTheWay)
  const path = pathOf(to)
  if (areaOf(to) === areaOf(current)) {
    const isOut = pagesBelow(current).some((page) => pathOf(page) === path)
    if (isOut && entry.from === path) history.back()
    else navigate(to, { goesOn: isOut ? 'always' : 'far' })
    return
  }
  const last = recent(lastIn.get(areaOf(to)))?.route
  takeUp(last && (isForAll || last.view === to.view) ? last : to)
}

/** Opens what someone has left, with the pages below it, so that the way back leads out of it first as before. */
function takeUp(route: Route): void {
  const pages = pagesBelow(route)
  for (const page of pages.map(pathOf)) {
    // At the start of the app, Home is there already.
    if (page !== pathOf(current)) push(page)
    putBack(recent(left.get(page)))
  }
  navigate(route, { goesOn: pages.length > 0 ? 'always' : 'far' })
}

/** What is open, for another start of the app that goes on there. */
export function packOpen(): string {
  keepRow()
  keepPage()
  const pages = [...pagesBelow(seen.route), pageOf(seen.route)].map(pathOf)
  return JSON.stringify(pages.map((path) => [path, left.get(path)]))
}

/**
 * Goes on where the last start of the app has ended. Hardly anyone wants a list of yesterday, but an article that is not
 * read to its end waits for a day.
 */
export function goOnWith(text: string): void {
  const pages = JSON.parse(text) as [path: string, page: Left | undefined][]
  const last = pages.at(-1)?.[1]
  if (!last) return
  const age = Date.now() - last.at
  const isText = pagesBelow(last.route).length > 0
  if (age > (isText ? 24 * 3_600_000 : visitGap)) return
  isHomeOld = age > visitGap
  for (const [path, page] of pages) {
    if (!page) continue
    const { route, places, row } = page
    // The list behind an old article is another one by now.
    const old = {
      route,
      places: places.filter(([part]) => part !== 'list'),
      row: row && { top: 0, lines: row.lines },
    }
    left.set(path, { ...(isHomeOld ? old : { route, places, row }), at: Date.now() })
  }
  takeUp(last.route)
  // It is still the first page of this start, and new articles may stand above the old place in its list.
  isReturn = false
}

/** The back button of Android. Says whether there was anything to go back to. */
export function stepBack(): boolean {
  // What was closed without this button has left its entries.
  if (layers.length === 0 && (entry.page ?? entry.step) === 0) return false
  history.back()
  return true
}

/** While something lies on top of the page, the back button closes it and leaves the page as it is. So does a link. */
export function useLayer(isOpen: boolean, close: () => void, staysWithLinks = false): void {
  const latest = useRef(close)
  latest.current = close
  // What leads to a page closes the layers, and may open one of them again before React has seen that it was closed.
  const [closed, setClosed] = useState(0)
  // As soon as someone sees it, the way back closes it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the layer is a new one after it was closed
  useLayoutEffect(() => {
    if (!isOpen) return
    // What was closed before may have left its entry, and then that one serves again.
    if (entry.page === undefined || layers.some(({ step }) => step === entry.step)) {
      entry = { step: entry.step + 1, page: entry.page ?? entry.step, from: entry.from }
      history.pushState(entry, '')
    }
    const layer = {
      step: entry.step,
      close: () => {
        latest.current()
        setClosed((times) => times + 1)
      },
      staysWithLinks,
    }
    layers.push(layer)
    return () => {
      const at = layers.indexOf(layer)
      if (at >= 0) layers.splice(at, 1)
    }
    // Once a phone stands upright again, the assistant lies above a page that was opened beside it.
  }, [isOpen, staysWithLinks, closed])
}

type Places = Map<Part, number>
/** How far each part of the page was scrolled, for every entry of the history. */
const places = new Map<number, Places>()
const rows = new Map<number, FirstRow>()

function keepRow(): void {
  const row = whereNow(rows.get(seen.place))
  if (row) rows.set(seen.place, row)
  else rows.delete(seen.place)
}

/** A page that is loaded again finds its places here, also a tab that the browser had put to sleep. */
const placesKey = 'flugpost:places'
const nameOfPage = () => `${seen.place} ${address}`

function keepPlaces(): void {
  keepRow()
  const at = seen.place
  const kept = { page: nameOfPage(), places: [...(places.get(at) ?? [])], row: rows.get(at) }
  sessionStorage.setItem(placesKey, JSON.stringify(kept))
}
addEventListener('pagehide', keepPlaces)
document.addEventListener('visibilitychange', () => document.hidden && keepPlaces())

function findPlaces(): void {
  try {
    const kept = JSON.parse(sessionStorage.getItem(placesKey) ?? '{}')
    if (kept.page !== nameOfPage()) return
    places.set(seen.place, new Map(kept.places))
    if (kept.row) rows.set(seen.place, kept.row)
  } catch {
    // Some browsers refuse even a look at their storage.
  }
}
if (oldEntry) findPlaces()

/** For a list that has to begin at its top when the page is loaded again. */
export const forgetListPlace = () => places.get(seen.place)?.delete('list')

/** How someone left a page: what was open in it, and how far each part of it was scrolled. */
interface Left {
  route: Route
  at: number
  places: [Part, number][]
  row?: FirstRow
}
/** By the address of the page, without the article that was open. */
const left = new Map<string, Left>()
/** The last one of each area that the names at the top and at the bottom lead to. */
const lastIn = new Map<Route['view'], Left>()
const areaOf = ({ view }: Route) =>
  isIncoming(view) || (view === 'feeds' && !isSingle()) ? 'unread' : view
/** After a while the news are others, and a page begins at its top again. */
const recent = (page: Left | undefined) =>
  page && Date.now() - page.at < visitGap ? page : undefined

/** An address that opens a field to type in is still the same page. */
const pageOf = ({ view, id }: Route): Route =>
  view === 'feeds' && id === 'add' ? { view } : { view, id }

/** Where the way out of an article or of a summary leads, the outermost page first. */
function pagesBelow({ view, id, article }: Route): Route[] {
  const list: Route[] = view === 'summaries' && id ? [{ view }] : []
  return article ? [...list, { view, id }] : list
}

function keepPage(): void {
  const { route, place, isGone } = seen
  if (isGone) return
  const page = {
    route: route.article ? route : pageOf(route),
    at: Date.now(),
    places: [...(places.get(place) ?? [])],
    row: rows.get(place),
  }
  left.set(pathOf(pageOf(route)), page)
  // On a phone, a feed is a page of Feeds that only looks like the lists of Home. Home leads back to one of its own.
  // Elsewhere, Feeds leads back to a list, and not to Discover.
  if (route.view !== (isSingle() ? 'feed' : 'feeds')) lastIn.set(areaOf(route), page)
}

function putBack(page: Left | undefined): void {
  places.set(entry.step, new Map(page?.places))
  if (page?.row) rows.set(entry.step, page.row)
  else rows.delete(entry.step)
}

/** Settings and texts that a link names begin at their top. */
const hasPlace = ({ view, id, article }: Route) =>
  !article &&
  view !== 'search' &&
  (isHome(view) || isList(view) || view === 'feeds' || (!id && /^(summaries|settings)$/.test(view)))

/**
 * Whether a page that opens goes on where someone left it. A link only leads back to one that was scrolled down. Whoever
 * was at its top would rather see what is new there.
 */
type GoesOn = 'always' | 'far'
function goOn(when: GoesOn | undefined): boolean {
  const page = when && recent(left.get(pathOf(pageOf(current))))
  if (!page) return false
  const isFar = page.places.some(([part, top]) => part !== 'reader' && top > 0)
  if (when === 'far' && !(isFar && hasPlace(current))) return false
  putBack(page)
  return true
}

/** A list stays where it is while its articles open one after the other. */
function startPlaces(before: Route, after: Route): void {
  const isSame = before.view === after.view && before.id === after.id
  const known = new Map(isSame ? places.get(seen.place) : [])
  // Another article begins at its top, which nobody has to scroll to.
  if (before.article !== after.article) known.delete('reader')
  places.set(entry.step, known)
  const row = rows.get(seen.place)
  if (isSame && row) rows.set(entry.step, row)
  else rows.delete(entry.step)
}

document.addEventListener(
  'scroll',
  ({ target }) => {
    if (!(target instanceof HTMLElement)) return
    const part = partAt(target)
    if (!part) return
    const known: Places = places.get(seen.place) ?? new Map()
    places.set(seen.place, known.set(part, target.scrollTop))
  },
  { capture: true, passive: true },
)

/**
 * Puts a part back to its old place, or shows something else there that would be out of sight. After a turn of the phone
 * it is in its place already.
 */
export function returnTo(part: Part, goal: Element | null | undefined, isTurned = false): void {
  const box = boxOf(part)
  if (!box) return
  const known: Places = places.get(seen.place) ?? new Map()
  if (!isTurned) box.scrollTop = known.get(part) ?? box.scrollTop
  if (goal) {
    const page = box.getBoundingClientRect()
    const { top, bottom } = goal.getBoundingClientRect()
    if (bottom < page.top + 40 || top > page.bottom - 40)
      goal.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
  // The rows get their new height only when they are drawn. The page follows them then, and a number would lead it back.
  if (isTurned) known.delete(part)
  else known.set(part, box.scrollTop)
  places.set(seen.place, known)
}

/** Whether a part was made anew behind an article, and gets its old place from useReturnToPlace. */
export const isToReturn = (part: Part): boolean =>
  isReturn && boxOf(part)?.scrollTop === 0 && Boolean(places.get(seen.place)?.get(part))

/** Whoever goes back or loads the page again finds it the way they left it, as soon as it is long enough again. */
export function useReturnToPlace(route: Route): void {
  const before = useRef(route)
  useEffect(() => {
    const last = before.current
    before.current = route
    const isFirst = last === route
    if (!isReturn && !isFirst) return
    const wanted = new Map(places.get(seen.place))
    const isSameList = last.view === route.view && last.id === route.id
    if (isSameList && (boxOf('list')?.scrollTop ?? 0) > 0) wanted.delete('list')
    const still = new Map<string, number>()
    let frames = 0
    let frame = 0
    // After loading, an article may still be on its way.
    const most = isFirst ? 600 : 90
    const restore = () => {
      for (const [part, top] of wanted) {
        // What comes late can still move the page, so it has to be there for a moment.
        const times = bringBack(part, top, rows.get(seen.place)) ? (still.get(part) ?? 0) + 1 : 0
        if (times < 4) still.set(part, times)
        else {
          wanted.delete(part)
          // Someone may have gone on to an article further down before they went to another page.
          if (part === 'list' && isSameList && !route.article)
            rowOf(last.article)?.scrollIntoView({ block: 'nearest' })
        }
      }
      if (wanted.size > 0 && ++frames < most) frame = requestAnimationFrame(restore)
    }
    restore()
    const stop = () => cancelAnimationFrame(frame)
    addEventListener('wheel', stop, { once: true, passive: true })
    addEventListener('keydown', stop, { once: true })
    addEventListener('touchstart', stop, { once: true, passive: true })
    // Also for someone who drags the scroll bar.
    addEventListener('pointerdown', stop, { once: true, passive: true })
    return () => {
      stop()
      removeEventListener('wheel', stop)
      removeEventListener('keydown', stop)
      removeEventListener('touchstart', stop)
      removeEventListener('pointerdown', stop)
    }
  }, [route])
}

/**
 * What someone pressed is gone with the page before. A screen reader would begin at the top of the whole app again, so
 * it goes on in the new page, or at its title when that can have the focus, and after the way back at the link that led
 * away. A page that knows a better place takes the focus first.
 */
export function useFocusOnPage(route: Route): void {
  const path = pathOf(route)
  const before = useRef(path)
  useEffect(() => {
    const last = before.current
    if (last === path) return
    before.current = path
    const timer = setTimeout(() => {
      const page = document.querySelector<HTMLElement>('#main')
      const title = page?.querySelector<HTMLElement>('h1[tabindex]')
      // The keys that open a page leave the focus on all of it.
      const isOnPage = title && document.activeElement === page
      if (document.activeElement !== document.body && !isOnPage) return
      const link = page?.querySelector<HTMLElement>(`a[href="${CSS.escape(last)}"]`)
      const place = isReturn && link?.checkVisibility() ? link : (title ?? page)
      place?.focus({ preventScroll: true })
    }, 300)
    return () => clearTimeout(timer)
  }, [path])
}
