import { type RefObject, useEffect, useRef } from 'react'

interface Pull {
  /** What moves with the finger. It gets the distance as `--pull` and `data-ready` once letting go counts. */
  sign: RefObject<HTMLElement | null>
  /** What the finger pulls, once it is scrolled to this edge. */
  box: () => HTMLElement | null | undefined
  /** A change of it means that there may be another box. */
  of?: unknown
  edge: 'top' | 'bottom'
  /** Without something to do, there is nothing to pull. */
  run: (() => void) | undefined
  /** How far the sign follows, so that pulling feels like pulling on something. */
  weight?: number
}

const enough = 64

/** Pulling a page over its edge, as phones do it. */
export function usePull({ sign, box: find, of, edge, run, weight = 0.5 }: Pull): void {
  const latest = useRef(run)
  latest.current = run
  const place = useRef(find)
  place.current = find
  const isOn = Boolean(run)
  // biome-ignore lint/correctness/useExhaustiveDependencies: see `of`
  useEffect(() => {
    const box = place.current()
    if (!box || !isOn || !('ontouchstart' in window)) return
    const listeners = new AbortController()
    const { signal } = listeners
    let from: Touch | undefined
    let by = 0

    const show = (next: number) => {
      by = next
      const element = sign.current
      if (!element) return
      element.style.setProperty('--pull', String(next))
      element.toggleAttribute('data-pulled', next > 0)
      element.toggleAttribute('data-ready', next >= enough)
    }
    const isAtEdge = () =>
      edge === 'top' ? box.scrollTop <= 0 : box.scrollTop + box.clientHeight >= box.scrollHeight - 1

    const onMove = (event: TouchEvent) => {
      const [touch] = event.touches
      if (!from || !touch) return
      const moved = (touch.clientY - from.clientY) * (edge === 'top' ? 1 : -1)
      // The first movement tells whether this is a pull. Everything else belongs to the browser.
      const isPull = by > 0 || (moved > Math.abs(touch.clientX - from.clientX) && isAtEdge())
      if (!isPull || !event.cancelable) {
        from = undefined
        return show(0)
      }
      event.preventDefault()
      const free = Math.max(0.1, moved * weight)
      show(free > enough ? enough + (free - enough) * Math.min(1, weight * 0.4) : free)
    }
    const onEnd = ({ type }: TouchEvent) => {
      // The phone may take the finger away, for example for its own gestures. That is not letting go.
      if (type === 'touchend' && by >= enough) latest.current?.()
      from = undefined
      if (by > 0) show(0)
    }
    // Only a finger at the edge has to wait for this, so that scrolling stays as fast as it is.
    let isListening = false
    const listen = () => {
      if (isAtEdge() === isListening) return
      isListening = !isListening
      if (isListening) box.addEventListener('touchmove', onMove, { signal, passive: false })
      else box.removeEventListener('touchmove', onMove)
    }
    const onStart = (event: TouchEvent) => {
      listen()
      from = event.touches.length === 1 && isAtEdge() ? event.touches[0] : undefined
    }
    listen()
    box.addEventListener('scroll', listen, { signal, passive: true })
    box.addEventListener('touchstart', onStart, { signal, passive: true })
    box.addEventListener('touchend', onEnd, { signal })
    box.addEventListener('touchcancel', onEnd, { signal })
    return () => listeners.abort()
  }, [isOn, of, edge, weight, sign])
}
