/** As long as the browser lets a swipe roll out, although nothing on the page moves any more. */
const rolling = 1200

let stop: (() => void) | undefined

// The page puts the focus on an article that someone comes back to. After a swipe, browsers take that for the work of a
// key and draw a frame around it, so the styles know whether it was a finger. A menu wants to know it too, and a pen is in
// the same hand.
for (const kind of ['pointerdown', 'keydown'] as const)
  addEventListener(
    kind,
    (event) =>
      document.documentElement.toggleAttribute(
        'data-touch',
        event instanceof PointerEvent && event.pointerType !== 'mouse',
      ),
    { capture: true, passive: true },
  )

/**
 * Makes the next tap count after a finger has slid. The browser takes it for the tap that stops a rolling page and makes no click
 * of it, so for a moment every link and button gets its click from here.
 */
export function keepTaps() {
  stop?.()
  let from: { x: number; y: number; at: number } | undefined
  const onDown = (event: TouchEvent) => {
    const [finger, second] = event.touches
    from =
      finger && !second ? { x: finger.clientX, y: finger.clientY, at: event.timeStamp } : undefined
  }
  const onUp = (event: TouchEvent) => {
    const finger = event.changedTouches[0]
    if (!from || !finger || !event.cancelable || event.timeStamp - from.at > 400) return
    if (Math.hypot(finger.clientX - from.x, finger.clientY - from.y) > 10) return
    if (!(event.target instanceof Element && event.target.closest('a, button'))) return
    // Without this the browser may still add its own click.
    event.preventDefault()
    event.target.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: finger.clientX,
        clientY: finger.clientY,
      }),
    )
  }
  const timer = setTimeout(() => stop?.(), rolling)
  addEventListener('touchstart', onDown, { capture: true, passive: true })
  addEventListener('touchend', onUp, { capture: true, passive: false })
  stop = () => {
    clearTimeout(timer)
    removeEventListener('touchstart', onDown, { capture: true })
    removeEventListener('touchend', onUp, { capture: true })
    stop = undefined
  }
}
