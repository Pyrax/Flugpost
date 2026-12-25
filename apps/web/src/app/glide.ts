import { store } from '@flugpost/app/store'
import { flushSync } from 'react-dom'
import { floatOn, lift, look } from './flight.ts'
import { drawn, wait } from './wait.ts'

/*
 * Movements in the Android app. While its WebView has much to draw, a view transition there shows an empty page, or the
 * old one once more. So here the old page stays where it is until the new one is drawn, and only then one fades.
 */

/** The article as it was, in copies of what is around it, so that it looks the same there. */
function keep(article: HTMLElement) {
  const places = [article, ...article.querySelectorAll('.reader')].map(
    (part) => [part, part.scrollTop] as const,
  )
  const inner = article.parentElement?.cloneNode(false) as HTMLElement
  let outer = inner
  for (let part = article.parentElement; part && !part.matches('.app'); part = part.parentElement) {
    outer.removeAttribute('id')
    const around = part.parentElement?.cloneNode(false) as HTMLElement
    around.append(outer)
    outer = around
  }
  outer.classList.add('leaving')
  outer.inert = true
  return {
    page: outer,
    /** Once React has let it go. */
    show() {
      inner.append(article)
      document.body.append(outer)
      for (const [part, top] of places) part.scrollTop = top
    },
  }
}

/** Home stays below an article that comes. */
export const homeStays = store(false)

const fading = { duration: 200, easing: 'ease-out', fill: 'both' } as const

/** Whether what flies has left its place. A slow phone needs a moment to draw the next page before that. */
export let hasBegun = true

/** Ends the movement that is on its way, with everything in its place. */
export let settle = () => {}

/** Opens an article over its page, or takes it away from there. `pieceOf` finds what flies, on each of the two. */
export async function glide(
  isOpening: boolean,
  pieceOf: (isNear: boolean) => HTMLElement | undefined,
  show: () => void,
): Promise<void> {
  const root = document.documentElement
  const from = look(pieceOf(!isOpening))
  const article = document.querySelector<HTMLElement>('.main .article')
  const old = !isOpening && article ? keep(article) : undefined
  root.dataset.glide = isOpening ? 'in' : 'out'
  hasBegun = false
  flushSync(() => {
    homeStays.set(isOpening)
    show()
  })
  old?.show()
  if (old && from?.isShip) floatOn(from.time, from.element)

  const page = old?.page ?? document.querySelector<HTMLElement>('.main .article')
  const fades = [
    page?.animate({ opacity: isOpening ? [0.001, 1] : [0.999, 0] }, fading),
    document
      .querySelector('.app > .top')
      ?.animate({ opacity: isOpening ? [1, 0] : [0, 1] }, fading),
  ]
  const goal = () => look(pieceOf(isOpening), from?.element)
  const near = goal()
  const flight = from && near && from.isShip === near.isShip ? lift(from, near) : undefined
  const originals = from && near && flight ? [from.element, near.element] : []
  // The build writes 380ms as .38s.
  const time = getComputedStyle(root).getPropertyValue('--fly')
  const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000)
  const flying = { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'both' } as const
  // Lists have no airship, so it comes from the side.
  if (isOpening && near?.isShip && !flight)
    fades.push(near.element.animate({ opacity: [0.001, 1], translate: ['45cqw', '0'] }, flying))
  for (const fade of fades) fade?.pause()

  let isOver = false
  const end = () => {
    if (isOver) return
    isOver = hasBegun = true
    settle = () => {}
    removeEventListener('touchstart', end)
    flushSync(() => homeStays.set(false))
    for (const element of originals) element.style.removeProperty('visibility')
    for (const fade of fades) fade?.cancel()
    delete root.dataset.glide
    old?.page.remove()
    // What stands on it there comes softly.
    const landed = flight?.copy.animate({ opacity: 0 }, 120)
    landed?.finished.finally(() => flight?.copy.remove())
  }
  settle = end
  addEventListener('touchstart', end, { passive: true })
  await Promise.allSettled([drawn(), flight?.ready()])
  if (isOver) return
  // By now, the page is where it was before.
  const to = goal()
  // The one in flight covers the other two now, so nobody sees them go.
  for (const element of originals) element.style.visibility = 'hidden'
  hasBegun = true
  for (const fade of fades) fade?.play()
  const flown = to && flight?.fly(to, flying)
  await Promise.allSettled([flown?.finished, ...fades.map((fade) => fade?.finished)])
  end()
}

/** Changes how everything looks behind a veil. `ready` tells what the new look still needs. */
export async function veil(change: () => void, ready: () => Promise<unknown>): Promise<void> {
  const cover = document.createElement('div')
  cover.className = 'veil'
  document.body.append(cover)
  await cover.animate({ opacity: [0, 1] }, { duration: 140, fill: 'both' }).finished
  flushSync(change)
  await Promise.race([ready(), wait(600)])
  await drawn()
  await cover.animate({ opacity: [1, 0] }, { duration: 260, fill: 'both' }).finished
  cover.remove()
}
