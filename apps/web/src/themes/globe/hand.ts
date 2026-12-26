import type { Spot } from './sphere.ts'
import type { Stage } from './stage.ts'

/** How far a finger or a mouse may shake until it is a pull and no tap. */
const shake = 6
/** How close to a place the mouse has to be, in pixels. */
const reach = 16

/**
 * A finger or the mouse turns the globe, and finds the places on it. Up and down belongs to the page for a finger, see
 * `touch-action` in style.css.
 */
export function listenToHand(
  { canvas, drag, drop, placeAt }: Stage,
  {
    point,
    turn,
  }: {
    /** The mouse is over a place, or somebody taps. Beside all places there is none. */
    point(place: Spot | undefined, isTap: boolean): void
    /** It begins to turn. */
    turn(): void
  },
): () => void {
  const listeners = new AbortController()
  const { signal } = listeners
  let from: { id: number; x: number; y: number; time: number } | undefined
  /** The place that the mouse was over last. The globe turns to it at once, and a click has to find it all the same. */
  let over: { place: Spot; x: number; y: number } | undefined
  let isPull = false
  let speed = [0, 0]

  const at = ({ offsetX, offsetY, pointerType }: PointerEvent) =>
    placeAt(offsetX, offsetY, pointerType === 'mouse' ? reach : 28)
  const tapped = (event: PointerEvent) => {
    const isStill = over && Math.hypot(event.clientX - over.x, event.clientY - over.y) < reach
    return isStill ? over?.place : at(event)
  }

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return
    from = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp }
    isPull = false
    speed = [0, 0]
    canvas.setPointerCapture(event.pointerId)
  }
  const onMove = (event: PointerEvent) => {
    if (!from) {
      if (event.pointerType !== 'mouse') return
      const place = at(event)
      if (place) over = { place, x: event.clientX, y: event.clientY }
      canvas.style.cursor = place ? 'pointer' : ''
      return point(place, false)
    }
    // A second finger does nothing.
    if (event.pointerId !== from.id) return
    const by = [event.clientX - from.x, event.clientY - from.y] as const
    if (!isPull && Math.hypot(...by) < shake) return
    if (!isPull) {
      // The browser needs a moment to see that a finger scrolls, and by then the globe would have moved.
      const isScroll = event.pointerType !== 'mouse' && Math.abs(by[0]) <= Math.abs(by[1])
      from = isScroll ? undefined : from
      if (!from) return
      over = undefined
      turn()
    }
    isPull = true
    const seconds = Math.max(0.004, (event.timeStamp - from.time) / 1000)
    // The last movements together tell how fast it goes on.
    speed = speed.map((old, index) => old * 0.6 + ((by[index] ?? 0) / seconds) * 0.4)
    from = { ...from, x: event.clientX, y: event.clientY, time: event.timeStamp }
    canvas.style.cursor = 'grabbing'
    drag(...by)
  }
  const onUp = (event: PointerEvent) => {
    if (!from || event.pointerId !== from.id) return
    const isLate = event.type === 'pointercancel' || event.timeStamp - from.time > 80
    from = undefined
    canvas.style.cursor = ''
    if (isPull) drop(isLate ? 0 : (speed[0] ?? 0), isLate ? 0 : (speed[1] ?? 0))
    else if (event.type === 'pointerup') point(tapped(event), true)
  }
  canvas.addEventListener('pointerdown', onDown, { signal })
  canvas.addEventListener('pointermove', onMove, { signal })
  canvas.addEventListener('pointerup', onUp, { signal })
  canvas.addEventListener('pointercancel', onUp, { signal })
  return () => {
    listeners.abort()
    if (from && isPull) drop(0, 0)
  }
}
