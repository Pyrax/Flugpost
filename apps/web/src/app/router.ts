import { parseRoute, pathOf, type Route } from '@flugpost/app/route'
import { visitGap } from '@flugpost/core'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { smooth } from './platform.ts'

export { parseRoute, pathOf, type Route } from '@flugpost/app/route'

/** What the browser keeps with every entry of its history, also when the page is loaded again. */
interface Entry {
  step: number
  /** Such an entry only exists so that the back button closes something on top of a page. This is the step of that page. */
  page?: number
}

/** Lists of what came in. On a phone they are a part of Home, see Filters.tsx. */
const incoming = new Set<Route['view']>(['unread', 'all', 'feed', 'folder', 'alerts'])
export const isIncoming = (view: Route['view']) => incoming.has(view)
export const isHome = (view: Route['view']) => view === 'home' || isIncoming(view)
/** Everything that shows as a list, with the open article beside it. */
export const isList = (view: Route['view']) =>
  isIncoming(view) || view === 'bookmarks' || view === 'search'

const listeners = new Set<() => void>()
let address = location.hash
let current = parseRoute(address)
/** Undefined for a page that is new, and not loaded again. */
const oldEntry = readEntry()
let entry: Entry = oldEntry ?? { step: 0 }
/** What lies on top of a page belongs to the place of that page. */
const placeOf = ({ step, page = step }: Entry) => page
/** What is on the screen. It follows as soon as the next page is ready. */
let seen = { route: current, place: placeOf(entry) }
/** Whether the person came here with the back or forward button, and not to something new. */
let isReturn = false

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
history.replaceState(entry, '')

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

const update = (hasMoved = false) => {
  if (address === location.hash) return
  keepRow()
  address = location.hash
  const before = current
  current = parseRoute(address)
  if (isFrontPage(current)) {
    if (isHomeOld) isReturn = false
    isHomeOld = false
  }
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
    entry = { step: from.step + 1 }
    history.replaceState(entry, '')
    isReturn = false
    return update(hasMoved)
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

/** After a feed or folder is gone, its page is not the right place any more. A feed that moved is another one, `next`. */
export const leavePage = (id: string, next?: string) => {
  if (current.id === id)
    navigate(next ? { view: 'feed', id: next } : { view: 'home' }, { replace: true })
}

export function navigate(route: Route, { replace = false } = {}): void {
  const path = pathOf(route)
  // Home has two addresses: at the start of the app it has none.
  if (path === pathOf(current)) return
  // A menu or a question that was closed has left its entry above the page. That page is the one to replace, or the back
  // button would lead to a summary that was deleted.
  const { page } = entry
  if (replace && page !== undefined && layers.every(({ step }) => step <= page)) {
    afterwards = () => navigate(route, { replace })
    history.go(page - entry.step)
    return
  }
  entry = { step: entry.step + (replace ? 0 : 1) }
  isReturn = false
  if (replace) history.replaceState(entry, '', path)
  else history.pushState(entry, '', path)
  update()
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

/** For a key, and for a button in a message, which shows above everything else. */
export function leadTo(route: Route, options?: { replace?: boolean }): void {
  closeLayers(isInTheWay)
  navigate(route, options)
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
  useEffect(() => {
    if (!isOpen) return
    // What was closed before may have left its entry, and then that one serves again.
    if (entry.page === undefined || layers.some(({ step }) => step === entry.step)) {
      entry = { step: entry.step + 1, page: entry.page ?? entry.step }
      history.pushState(entry, '')
    }
    const layer = {
      step: entry.step,
      close: () => latest.current(),
      staysWithLinks,
    }
    layers.push(layer)
    return () => {
      const at = layers.indexOf(layer)
      if (at >= 0) layers.splice(at, 1)
    }
    // Once a phone stands upright again, the assistant lies above a page that was opened beside it.
  }, [isOpen, staysWithLinks])
}

/** How far each part of the page was scrolled, for every entry of the history. */
const places = new Map<number, Map<string, number>>()
const parts = {
  // The last ones are the pages of the settings. The first start is no place to come back to, and Home follows it.
  page: '#main .page, .home, .article > .pane-scroll:not(.reader)',
  list: '.list > .pane-scroll',
  reader: '.reader',
}

/** Home stays where it is behind other pages, and an article that fades away is over, see glide.ts. */
const isOpen = (box: HTMLElement) => box.checkVisibility() && !box.closest('.leaving')
const boxOf = (part: string) =>
  [...document.querySelectorAll<HTMLElement>(parts[part as keyof typeof parts])].find(isOpen)
/** Whether someone is at the top of a list or of Home, where new articles may come in by themselves. */
export const isAtTop = () => (boxOf('list') ?? boxOf('page'))?.scrollTop === 0
/** What the keys scroll. What someone has opened stands last, after the feeds and the list. */
export const pageBox = () =>
  [...document.querySelectorAll<HTMLElement>('#main :is(.home, .page, .pane-scroll)')].findLast(
    isOpen,
  )

/**
 * The rows of a list in the portions that are in sight. The others are not drawn yet, and the browser would have to lay
 * out all of them only to say where they are. Summaries has rows without portions, which count one by one.
 */
export function rowsInSight(box = boxOf('list')): HTMLElement[] {
  if (!box) return []
  const sight = box.getBoundingClientRect()
  return [...box.querySelectorAll<HTMLElement>('.rows, :not(.rows) > .row')]
    .filter((part) => {
      const { top, bottom } = part.getBoundingClientRect()
      return bottom > sight.top && top < sight.bottom
    })
    .flatMap((part) =>
      part.matches('.row') ? part : [...part.querySelectorAll<HTMLElement>('.row')],
    )
}

/**
 * The first article in sight of a list, and how far below its top. Articles that were never drawn only guess their
 * height, so after a hundred of them the number alone leads somewhere else.
 */
const rows = new Map<number, { id?: string; top: number }>()
const topOf = (element: Element) => element.getBoundingClientRect().top

const rowOf = (id = '') =>
  boxOf('list')?.querySelector<HTMLElement>(`.row[data-id="${CSS.escape(id)}"]`)

function keepRow(): void {
  const box = boxOf('list')
  if (!box) return
  const start = topOf(box)
  const below = rowsInSight().filter((row) => topOf(row) >= start)
  // After the page is loaded again, those that were read may be gone.
  const row =
    below.find((row) => row.dataset.read === 'false' && topOf(row) < start + box.clientHeight) ??
    below[0]
  if (row) rows.set(seen.place, { id: row.dataset.id, top: topOf(row) - start })
  // One that is taller than the list may fill it alone.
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

/** Scrolls a part to its old place, and says whether it was there already. */
function bringBack(part: string, top: number): boolean {
  const box = boxOf(part)
  if (!box) return false
  const kept = part === 'list' ? rows.get(seen.place) : undefined
  const row = kept && box.querySelector(`.row[data-id="${kept.id}"]`)
  const goal = row ? Math.max(0, box.scrollTop + topOf(row) - topOf(box) - kept.top) : top
  if (Math.abs(box.scrollTop - goal) < 2) return true
  box.scrollTop = goal
  return false
}

/** A list stays where it is while its articles open one after the other. */
function startPlaces(before: Route, after: Route): void {
  const isSame = before.view === after.view && before.id === after.id
  places.set(entry.step, new Map(isSame ? places.get(seen.place) : []))
  const row = rows.get(seen.place)
  if (isSame && row) rows.set(entry.step, row)
  else rows.delete(entry.step)
}

document.addEventListener(
  'scroll',
  ({ target }) => {
    if (!(target instanceof HTMLElement)) return
    const part = Object.entries(parts).find(([, selector]) => target.matches(selector))?.[0]
    if (!part || !isOpen(target)) return
    const known = places.get(seen.place) ?? new Map<string, number>()
    places.set(seen.place, known.set(part, target.scrollTop))
  },
  { capture: true, passive: true },
)

/**
 * Puts a part back to its old place, or shows something else there that would be out of sight. After a turn of the phone
 * it is in its place already.
 */
export function returnTo(
  part: keyof typeof parts,
  goal: Element | null | undefined,
  isTurned = false,
): void {
  const box = boxOf(part)
  if (!box) return
  const known = places.get(seen.place) ?? new Map<string, number>()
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
export const isToReturn = (part: keyof typeof parts): boolean =>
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
        const times = bringBack(part, top) ? (still.get(part) ?? 0) + 1 : 0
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
