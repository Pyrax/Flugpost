/*
 * What flies between a story and its article in the Android app: a photo, or the whole airship with its board. A copy of
 * it flies over both pages, and shows only what the page around it shows.
 */

/** Something on the page: how large it is, and what someone sees of it. The numbers are pixels of the screen. */
export interface Sight {
  element: HTMLElement
  isShip: boolean
  left: number
  top: number
  /** Its own size, which is the same on both pages, and the size of the screen for one pixel of that. */
  width: number
  height: number
  scale: number
  /** From the top, clockwise. */
  seen: [number, number, number, number]
  radius: number
  /** How far the ship is on its slow way up and down, in milliseconds. */
  time?: number
}

type Edges = Pick<DOMRect, 'top' | 'right' | 'bottom' | 'left'>

const pageOf = (element: Element) => element.closest('.home, .pane-scroll')?.getBoundingClientRect()

const within = (one: Edges, other: Edges): Sight['seen'] => [
  Math.max(one.top, other.top),
  Math.min(one.right, other.right),
  Math.min(one.bottom, other.bottom),
  Math.max(one.left, other.left),
]

/** It always floats on from where it is. After a minute it rests, and with each page this minute begins anew. */
export function timeOf(ship: HTMLElement): number | undefined {
  const [float] = ship.getAnimations()
  const { duration } = float?.effect?.getTiming() ?? {}
  return float && Number(float.currentTime) % (2 * Number(duration))
}

export function floatOn(time = 0, ...ships: HTMLElement[]): void {
  for (const ship of ships) for (const float of ship.getAnimations()) float.currentTime = time
}

/** The airship and its board have the size of their picture. When the page has gone on, it waits right above it. */
function lookAtShip(element: HTMLElement): Sight | undefined {
  const frame = element.parentElement
  const page = frame && pageOf(frame)
  // Home may also be behind a list, where nobody sees it.
  if (!page || !frame.checkVisibility()) return
  const [width, height] = [710, 460]
  const place = getComputedStyle(element)
  const { left, top } = frame.getBoundingClientRect()
  const scale = Number.parseFloat(place.width) / width
  return {
    element,
    isShip: true,
    left: left + Number.parseFloat(place.left),
    top: Math.max(top + Number.parseFloat(place.top), page.top - height * scale),
    width,
    height,
    scale,
    seen: within(frame.closest('.airship-hero')?.getBoundingClientRect() ?? page, page),
    radius: 0,
    time: timeOf(element),
  }
}

/**
 * The airship, or a photo in its frame when that is on the screen. `same` is the same photo elsewhere, while this one is
 * still on its way.
 */
export function look(frame: HTMLElement | undefined, same?: HTMLElement): Sight | undefined {
  if (frame?.matches('.ship')) return lookAtShip(frame)
  const image = frame?.matches('img') ? frame : frame?.querySelector('img')
  if (!frame || !(image instanceof HTMLImageElement)) return
  const file = !image.naturalWidth && same instanceof HTMLImageElement ? same : image
  const { naturalWidth, naturalHeight } = file
  if (!naturalWidth) return
  const box = image.getBoundingClientRect()
  const border = Number.parseFloat(getComputedStyle(image).borderTopWidth)
  const scale = Math.max(
    (box.width - 2 * border) / naturalWidth,
    (box.height - 2 * border) / naturalHeight,
  )
  const edge = frame.getBoundingClientRect()
  const [top, right, bottom, left] = within(edge, pageOf(image) ?? edge)
  const seen: Sight['seen'] = [
    Math.max(box.top + border, top),
    Math.min(box.right - border, right),
    Math.min(box.bottom - border, bottom),
    Math.max(box.left + border, left),
  ]
  if (seen[0] >= seen[2] || seen[3] >= seen[1]) return
  const radius = getComputedStyle(frame).borderTopLeftRadius
  return {
    element: image,
    isShip: false,
    left: box.left + (box.width - naturalWidth * scale) / 2,
    top: box.top + (box.height - naturalHeight * scale) / 2,
    width: naturalWidth,
    height: naturalHeight,
    scale,
    seen,
    radius: radius.endsWith('%')
      ? (Number.parseFloat(radius) / 100) * edge.width
      : Math.max(0, Number.parseFloat(radius) - border),
  }
}

const moveTo = (from: Sight, { left, top, scale }: Sight) =>
  `translate(${left - from.left}px, ${top - from.top}px) scale(${scale / from.scale})`

/** At the start of its way, and with its size there, so that it is sharp. */
function putAt(copy: HTMLElement, { left, top, width, height, scale }: Sight): void {
  Object.assign(copy.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width * scale}px`,
    height: `${height * scale}px`,
  })
}

/** A copy that flies over both pages. */
interface Flight {
  copy: HTMLElement
  fly: (to: Sight, time: KeyframeAnimationOptions) => Animation
}

function liftPhoto(from: Sight, image: HTMLImageElement): Flight {
  const at = (sight: Sight) => {
    const { left, top, width, height, scale, seen, radius } = sight
    const zoom = scale / from.scale
    const cut = [
      seen[0] - top,
      left + width * scale - seen[1],
      top + height * scale - seen[2],
      seen[3] - left,
    ].map((length) => `${length / zoom}px`)
    return {
      transform: moveTo(from, sight),
      clipPath: `inset(${cut.join(' ')} round ${radius / zoom}px)`,
    }
  }
  const copy = new Image()
  copy.referrerPolicy = 'no-referrer'
  copy.src = image.currentSrc
  putAt(copy, from)
  Object.assign(copy.style, at(from))
  return { copy, fly: (to, time) => copy.animate([at(from), at(to)], time) }
}

/** The photo on a board may change on the way, so the copy shows what the board of the next page does. */
function follow(ship: HTMLElement, copy: HTMLElement): void {
  const copies = copy.querySelectorAll('canvas')
  let isBehind = true
  const show = () => {
    const isChanging = ship.querySelector('[data-changing]') !== null
    if (isBehind || isChanging)
      for (const [at, board] of ship.querySelectorAll('canvas').entries()) {
        const canvas = copies[at]?.getContext('2d')
        if (!canvas) continue
        canvas.globalCompositeOperation = 'copy'
        canvas.drawImage(board, 0, 0)
      }
    isBehind = isChanging
    if (copy.isConnected) requestAnimationFrame(show)
  }
  show()
}

/**
 * The ship has many layers, and with these the browser may cut later than it moves. So it flies behind a window that has
 * the size of its page, and only this window is cut.
 */
function liftShip(from: Sight, near: Sight): Flight {
  const cut = ({ seen: [top, right, bottom, left] }: Sight) => ({
    clipPath: `inset(${top}px ${innerWidth - right}px ${innerHeight - bottom}px ${left}px)`,
  })
  const at = (sight: Sight) => ({ transform: moveTo(from, sight) })
  const copy = document.createElement('div')
  const box = document.createElement('div')
  box.append(near.element.cloneNode(true))
  copy.append(box)
  putAt(box, from)
  Object.assign(copy.style, cut(from))
  return {
    copy,
    fly(to, time) {
      copy.animate([cut(from), cut(to)], time)
      return box.animate([at(from), at(to)], time)
    },
  }
}

/** Takes it out of its page. What is `near` is the same on the other one. */
export function lift(from: Sight, near: Sight) {
  const { element } = from
  const isPhoto = element instanceof HTMLImageElement
  const { copy, fly } = isPhoto ? liftPhoto(from, element) : liftShip(from, near)
  copy.classList.add('flight')
  document.body.append(copy)
  const ship = copy.querySelector<HTMLElement>('.ship')
  if (ship) {
    follow(near.element, ship)
    floatOn(from.time, element, near.element, ship)
  }
  const images = isPhoto ? [copy as HTMLImageElement] : [...copy.querySelectorAll('img')]
  for (const image of images) image.decoding = 'sync'
  return { copy, fly, ready: () => Promise.all(images.map((image) => image.decode())) }
}
