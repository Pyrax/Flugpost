import { queries, useClient } from '@flugpost/app/data'
import type { Client } from '@flugpost/core'
import { useEffect } from 'react'
import { flushSync } from 'react-dom'
import { pathOf, type Route, setMover } from './router.ts'

/** Lists and articles share the screen when there is room, and then nothing has to move. */
const isAlone = ({ view }: Route) =>
  view === 'home' || matchMedia('(max-width: 820px)').matches || !document.querySelector('.reading')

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
    near: '.reader-body > :not(.reader-text) .photo, .reader-body > .photo',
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

let latest = 0

async function move(client: Client, before: Route, after: Route, show: () => void): Promise<void> {
  const turn = ++latest
  const isOpening = Boolean(after.article)
  const story = isOpening ? after : before
  const isPair =
    before.view === after.view && before.id === after.id && Boolean(before.article) !== isOpening
  const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (!isPair || isStill || !isAlone(after) || !('startViewTransition' in document)) return show()
  if (isOpening) {
    const id = after.article ?? ''
    // The article is there when the photo starts, but nobody waits for a slow one.
    await Promise.race([
      queries.prefetchQuery({
        queryKey: ['articles.get', { id }],
        queryFn: () => client.call('articles.get', { id }),
      }),
      new Promise((done) => setTimeout(done, 160)),
    ])
    if (turn !== latest) return
  }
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
    for (const motion of to?.element.closest('.story')?.getAnimations() ?? []) motion.finish()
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

/** The way from a story into its article and back is one movement. */
export function useMoves(): void {
  const client = useClient()
  useEffect(() => {
    setMover((before, after, show) => void move(client, before, after, show))
    return () => setMover(undefined)
  }, [client])
}
