import type { Spot } from './sphere.ts'
import type { Stage } from './stage.ts'

/** How far a finger or a mouse may shake until it is a pull and no tap. */
const shake = 6

/**
 * A finger or the mouse turns the globe, and finds the places on it. Up and down belongs to the page for a finger, see
 * `touch-action` in style.css.
 */
export function listenToHand(
  { canvas, drag, drop, placeAt }: Stage,
  onPoint: (place: Spot | undefined, isTap: boolean) => void,
): () => void {
  const listeners = new AbortController()
  const { signal } = listeners
  let from: { x: number; y: number; time: number } | undefined
  let isPull = false
  let speed = [0, 0]

  const at = ({ offsetX, offsetY, pointerType }: PointerEvent) =>
    placeAt(offsetX, offsetY, pointerType === 'mouse' ? 16 : 28)

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || !event.isPrimary) return
    from = { x: event.clientX, y: event.clientY, time: event.timeStamp }
    isPull = false
    speed = [0, 0]
  }
  const onMove = (event: PointerEvent) => {
    if (!from) {
      if (event.pointerType !== 'mouse') return
      const place = at(event)
      canvas.style.cursor = place ? 'pointer' : ''
      return onPoint(place, false)
    }
    const by = [event.clientX - from.x, event.clientY - from.y] as const
    if (!isPull && Math.hypot(...by) < shake) return
    if (!isPull) canvas.setPointerCapture(event.pointerId)
    isPull = true
    const seconds = Math.max(0.004, (event.timeStamp - from.time) / 1000)
    // The last movements together tell how fast it goes on.
    speed = speed.map((old, index) => old * 0.6 + ((by[index] ?? 0) / seconds) * 0.4)
    from = { x: event.clientX, y: event.clientY, time: event.timeStamp }
    canvas.style.cursor = 'grabbing'
    drag(...by)
  }
  const onUp = (event: PointerEvent) => {
    if (!from) return
    const isLate = event.timeStamp - from.time > 80
    from = undefined
    canvas.style.cursor = ''
    if (isPull) drop(isLate ? 0 : (speed[0] ?? 0), isLate ? 0 : (speed[1] ?? 0))
    else if (event.type === 'pointerup') onPoint(at(event), true)
  }
  canvas.addEventListener('pointerdown', onDown, { signal })
  canvas.addEventListener('pointermove', onMove, { signal })
  canvas.addEventListener('pointerup', onUp, { signal })
  canvas.addEventListener('pointercancel', onUp, { signal })
  canvas.addEventListener(
    'pointerleave',
    ({ pointerType }) => pointerType === 'mouse' && !from && onPoint(undefined, false),
    { signal },
  )
  return () => listeners.abort()
}
