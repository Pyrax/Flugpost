import { store } from '@flugpost/app/store'
import { flushSync } from 'react-dom'

/*
 * Movements in the Android app. While its WebView has much to draw, a view transition there shows an empty page, or the
 * old one once more. So here the old page stays where it is until the new one is drawn, and only then one fades.
 */

/** A photo on the page: how large it is, and what someone sees of it. The numbers are pixels of the screen. */
interface Sight {
  image: HTMLImageElement
  left: number
  top: number
  /** The size of the screen for one pixel of the file. */
  scale: number
  /** From the top, clockwise. */
  seen: [number, number, number, number]
  radius: number
}

/** Only a photo that is on the screen. `same` is the same one elsewhere, while this one is still on its way. */
function look(element: HTMLElement | undefined, same?: HTMLImageElement): Sight | undefined {
  const image = element?.matches('img') ? element : element?.querySelector('img')
  if (!element || !(image instanceof HTMLImageElement)) return
  const { naturalWidth, naturalHeight } = image.naturalWidth ? image : (same ?? image)
  if (!naturalWidth) return
  const box = image.getBoundingClientRect()
  const border = Number.parseFloat(getComputedStyle(image).borderTopWidth)
  const width = box.width - 2 * border
  const height = box.height - 2 * border
  const scale = Math.max(width / naturalWidth, height / naturalHeight)
  const frame = element.getBoundingClientRect()
  const page = image.closest('.home, .pane-scroll')?.getBoundingClientRect() ?? frame
  const radius = getComputedStyle(element).borderTopLeftRadius
  const seen: Sight['seen'] = [
    Math.max(box.top + border, frame.top, page.top),
    Math.min(box.right - border, frame.right, page.right),
    Math.min(box.bottom - border, frame.bottom, page.bottom),
    Math.max(box.left + border, frame.left, page.left),
  ]
  if (seen[0] >= seen[2] || seen[3] >= seen[1]) return
  return {
    image,
    left: box.left + (box.width - naturalWidth * scale) / 2,
    top: box.top + (box.height - naturalHeight * scale) / 2,
    scale,
    seen,
    radius: radius.endsWith('%')
      ? (Number.parseFloat(radius) / 100) * frame.width
      : Math.max(0, Number.parseFloat(radius) - border),
  }
}

/** The photo in flight. It has the size of its start, so that it is sharp there. */
function lift(from: Sight) {
  const width = from.image.naturalWidth * from.scale
  const height = from.image.naturalHeight * from.scale
  const at = ({ left, top, scale, seen, radius }: Sight) => {
    const zoom = scale / from.scale
    const cut = [
      seen[0] - top,
      left + width * zoom - seen[1],
      top + height * zoom - seen[2],
      seen[3] - left,
    ].map((length) => `${length / zoom}px`)
    return {
      transform: `translate(${left - from.left}px, ${top - from.top}px) scale(${zoom})`,
      clipPath: `inset(${cut.join(' ')} round ${radius / zoom}px)`,
    }
  }
  const photo = new Image()
  photo.className = 'flight'
  photo.decoding = 'sync'
  photo.referrerPolicy = 'no-referrer'
  photo.src = from.image.currentSrc
  Object.assign(photo.style, {
    left: `${from.left}px`,
    top: `${from.top}px`,
    width: `${width}px`,
    height: `${height}px`,
    ...at(from),
  })
  document.body.append(photo)
  return {
    photo,
    fly: (to: Sight, time: KeyframeAnimationOptions) => photo.animate([at(from), at(to)], time),
  }
}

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

/** Two frames later, what has changed is on the screen. */
const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
const ease = 'cubic-bezier(0.2, 0.8, 0.2, 1)'
const fading = { duration: 200, easing: 'ease-out', fill: 'both' } as const

/** Ends the movement that is on its way, with everything in its place. */
export let settle = () => {}

/** Opens an article over its page, or takes it away from there. Its photo flies. */
export async function glide(
  isOpening: boolean,
  photoOf: (isNear: boolean) => HTMLElement | undefined,
  show: () => void,
): Promise<void> {
  const root = document.documentElement
  const from = look(photoOf(!isOpening))
  const article = document.querySelector<HTMLElement>('.main .article')
  const old = !isOpening && article ? keep(article) : undefined
  root.dataset.glide = isOpening ? 'in' : 'out'
  flushSync(() => {
    homeStays.set(isOpening)
    show()
  })
  old?.show()

  const page = old?.page ?? document.querySelector<HTMLElement>('.main .article')
  const fades = [
    page?.animate({ opacity: isOpening ? [0.001, 1] : [0.999, 0] }, fading),
    document
      .querySelector('.app > .top')
      ?.animate({ opacity: isOpening ? [1, 0] : [0, 1] }, fading),
  ]
  for (const fade of fades) fade?.pause()
  const goal = () => look(photoOf(isOpening), from?.image)
  const near = goal()
  const flight = from && near && lift(from)
  const originals = flight ? [from.image, near.image] : []

  let isOver = false
  const end = () => {
    if (isOver) return
    isOver = true
    settle = () => {}
    removeEventListener('touchstart', end)
    flushSync(() => homeStays.set(false))
    for (const image of originals) image.style.removeProperty('visibility')
    for (const fade of fades) fade?.cancel()
    delete root.dataset.glide
    old?.page.remove()
    // What stands on the photo there comes softly.
    const landed = flight?.photo.animate({ opacity: 0 }, 120)
    landed?.finished.finally(() => flight?.photo.remove())
  }
  settle = end
  addEventListener('touchstart', end, { passive: true })
  await Promise.allSettled([drawn(), flight?.photo.decode()])
  if (isOver) return
  // By now, the page is where it was before.
  const to = goal()
  // The one in flight covers the other two now, so nobody sees them go.
  for (const image of originals) image.style.visibility = 'hidden'
  const duration = Number.parseFloat(getComputedStyle(root).getPropertyValue('--fly')) || 380
  for (const fade of fades) fade?.play()
  const flown = to && flight?.fly(to, { duration, easing: ease, fill: 'both' })
  await Promise.allSettled([flown?.finished, ...fades.map((fade) => fade?.finished)])
  end()
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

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
