import { useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { glide, settle, veil } from './glide.ts'
import { isNarrow } from './platform.ts'
import { cameBack, isHome, pathOf, type Route, setMover } from './router.ts'

/** Its WebView needs movements of its own, see glide.ts. */
const isAndroid = () => document.documentElement.dataset.shell === 'android'

/** Lists and articles share the screen when there is room, and then nothing has to move. */
const isAlone = ({ view }: Route) =>
  view === 'home' || isNarrow() || !document.querySelector('.reading')

/** On a phone, the front page and the lists are one page that shows something else, see Filters.tsx. */
const isSwitch = (before: Route, after: Route) =>
  isNarrow() &&
  [before, after].every(({ view, article }) => !article && isHome(view)) &&
  before.view !== after.view

const nearPhoto = '.reader-body > :not(.reader-text) .photo, .reader-body > .photo'

/** The airship flies as a whole. In the other themes it is the photo of the story. */
const pieces = [
  {
    name: 'ship',
    far: () => document.querySelector<HTMLElement>('.main .airship'),
    near: '.airship-near',
  },
  {
    name: 'photo',
    far: photoOf,
    near: nearPhoto,
  },
]

/** The photo of a story where it was tapped, when it is on the screen. Behind a window, it is what the window shows. */
function photoOf(route: Route): HTMLElement | undefined {
  const links = document.querySelectorAll(`#main a[href="${CSS.escape(pathOf(route))}"]`)
  return [...links]
    .flatMap((link) => [...link.querySelectorAll<HTMLElement>('.photo')])
    .map((photo) => photo.closest<HTMLElement>('.window-frame') ?? photo)
    .find((photo) => {
      const { top, bottom, width } = photo.getBoundingClientRect()
      return width > 0 && bottom > 0 && top < innerHeight
    })
}

/** What flies: from a story into its article, and back to the same place. */
function find(route: Route, isNear: boolean): { name: string; element: HTMLElement } | undefined {
  for (const { name, far, near } of pieces) {
    const element = isNear ? document.querySelector<HTMLElement>(near) : far(route)
    if (element) return { name, element }
  }
  return undefined
}

/** What the page hides of it at the top and at the bottom. In flight, this comes out and goes away little by little. */
function cutOf(element: HTMLElement | undefined): string {
  const page = element?.closest('.home, .reader')
  if (!element || !page) return 'inset(0)'
  const seen = page.getBoundingClientRect()
  const { top, bottom, height } = element.getBoundingClientRect()
  // Where the edge of the page is soft, 8 pixels are about the middle of it.
  const edge = getComputedStyle(page).maskImage === 'none' ? 0 : 8
  const part = (hidden: number) =>
    hidden > 0 ? `${(((hidden + edge) / height) * 100).toFixed(2)}%` : '0%'
  return `inset(${part(seen.top - top)} 0 ${part(bottom - seen.bottom)})`
}

/**
 * Milliseconds that a tap may take until the next page is there. A slow page shows itself how far it is. The Android app
 * has everything on the phone, so it is there soon, and an empty page before it would only flash.
 */
const patience = () => (isAndroid() ? 1000 : 400)
let latest = 0

/** What moves in by itself is in its place at once. The depth of the pictures follows the page and not the clock. */
export function finishMoves(part: Element | null | undefined): void {
  for (const motion of part?.getAnimations({ subtree: true }) ?? []) {
    const isEndless = motion.effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY
    if (motion.timeline === document.timeline && !isEndless) motion.finish()
  }
}

const isStill = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches || !('startViewTransition' in document)
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Changes the page in one soft step. `ready` tells what it still needs then, and the old one stays for so long. */
export function softly(change: () => void, ready?: () => Promise<unknown>): void {
  if (isStill() || document.hidden || (isAndroid() && !ready)) {
    change()
    return
  }
  if (isAndroid() && ready) {
    void veil(change, ready)
    return
  }
  const transition = document.startViewTransition(async () => {
    flushSync(change)
    if (ready) await Promise.race([ready(), wait(600)])
  })
  // Another movement may begin before this one is over.
  transition.ready.catch(() => {})
}

async function move(
  before: Route,
  after: Route,
  waiting: Promise<unknown> | undefined,
  show: () => void,
): Promise<void> {
  const turn = ++latest
  settle()
  const isOpening = Boolean(after.article)
  const story = isOpening ? after : before
  const isPair =
    before.view === after.view && before.id === after.id && Boolean(before.article) !== isOpening
  if (waiting) {
    await Promise.race([waiting, wait(patience())])
    if (turn !== latest) return
  }
  if (isSwitch(before, after)) return softly(show)
  if (!isPair || isStill() || !isAlone(after) || (isAndroid() && !isNarrow())) return show()
  if (isAndroid())
    return glide(
      isOpening,
      (isNear) =>
        isNear ? (document.querySelector<HTMLElement>(nearPhoto) ?? undefined) : photoOf(story),
      show,
    )
  const from = find(story, !isOpening)
  from?.element.style.setProperty('view-transition-name', from.name)
  let to: ReturnType<typeof find>
  const root = document.documentElement
  root.toggleAttribute('data-returns', !isOpening)
  root.style.setProperty('--cut-from', cutOf(from?.element))
  const transition = document.startViewTransition(() => {
    from?.element.style.removeProperty('view-transition-name')
    flushSync(show)
    to = from && find(story, isOpening)
    to?.element.style.setProperty('view-transition-name', to.name)
    // The photo flies to where it stays, so its story must not grow at the same time.
    finishMoves(to?.element.closest('.story'))
  })
  const measure = () => root.style.setProperty('--cut-to', cutOf(to?.element))
  const measureTwice = () => {
    measure()
    // What moves with the page gets into its place two frames later.
    requestAnimationFrame(() => requestAnimationFrame(measure))
  }
  transition.ready.then(measureTwice, () => {})
  await transition.finished.catch(() => {})
  to?.element.style.removeProperty('view-transition-name')
}

/** The way from a story into its article and back is one movement. `prepare` loads what the next page begins with. */
export function useMoves(
  prepare: (route: Route, isReturn: boolean) => Promise<unknown> | undefined,
): void {
  const load = useRef(prepare)
  load.current = prepare
  useEffect(() => {
    setMover(
      (before, after, show) => void move(before, after, load.current(after, cameBack()), show),
    )
    return () => setMover(undefined)
  }, [])
}
