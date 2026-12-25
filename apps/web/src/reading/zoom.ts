interface Place {
  x: number
  y: number
}

const between = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value))
const apart = (a: Place, b: Place) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * Two fingers, a double tap, a click or the wheel make a picture larger, and one finger moves it. A swipe up or down puts
 * the whole picture away, and so does a tap beside it. The WebView of the app cannot do any of this by itself. On a
 * keyboard, + and - do it, and the arrows move it.
 */
export function makeZoomable(box: HTMLElement, picture: HTMLElement, onClose: () => void) {
  let scale = 1
  /** How far its middle is away from the middle of the box. */
  let at: Place = { x: 0, y: 0 }
  const fingers = new Map<number, Place>()
  let start = { place: { x: 0, y: 0 }, time: 0, isBeside: false, hasMoved: false }
  let lastTap = { place: { x: 0, y: 0 }, time: 0 }

  const show = (isSoft = false) => {
    picture.style.transition = isSoft ? 'transform 200ms, opacity 200ms' : ''
    picture.style.transform = `translate(${at.x}px, ${at.y}px) scale(${scale})`
    const isLeaving = scale === 1 && at.y !== 0
    picture.style.opacity = isLeaving ? String(1 - Math.min(0.6, Math.abs(at.y) / 400)) : ''
    box.toggleAttribute('data-large', scale > 1)
  }
  /** Its edges do not come further in than the edges of the screen. */
  const hold = ({ x, y }: Place): Place => {
    const [aside, above] = [
      Math.max(0, picture.offsetWidth * scale - box.clientWidth) / 2,
      Math.max(0, picture.offsetHeight * scale - box.clientHeight) / 2,
    ]
    return { x: between(x, -aside, aside), y: between(y, -above, above) }
  }
  /** With this it is as wide as the screen. A long comic strip is only a line at first. */
  const wide = () => box.clientWidth / Math.max(1, picture.offsetWidth)
  /** What is under the fingers stays there. */
  const zoom = (next: number, { x, y }: Place) => {
    const { left, top, width, height } = box.getBoundingClientRect()
    const from = { x: x - left - width / 2, y: y - top - height / 2 }
    const by = between(next, 1, Math.max(8, 3 * wide())) / scale
    scale *= by
    at = hold({ x: from.x - (from.x - at.x) * by, y: from.y - (from.y - at.y) * by })
  }
  const step = (place: Place) => {
    zoom(scale > 1 ? 1 : Math.max(2.5, wide()), place)
    show(true)
  }
  const middle = () => {
    const [a = { x: 0, y: 0 }, b = a] = [...fingers.values()]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, width: apart(a, b) }
  }

  const down = (event: PointerEvent) => {
    // The other buttons of a mouse have a menu.
    if (event.button !== 0) return
    const place = { x: event.clientX, y: event.clientY }
    if (fingers.size === 0)
      start = {
        place,
        time: event.timeStamp,
        isBeside: event.target !== picture,
        hasMoved: false,
      }
    else start.hasMoved = true
    fingers.set(event.pointerId, place)
    box.setPointerCapture(event.pointerId)
  }
  const move = (event: PointerEvent) => {
    if (!fingers.has(event.pointerId)) return
    const before = middle()
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    const now = middle()
    if (!start.hasMoved && apart(start.place, now) < 8) return
    start.hasMoved = true
    const next = { x: at.x + now.x - before.x, y: at.y + now.y - before.y }
    if (scale === 1 && fingers.size === 1) at = { x: 0, y: next.y }
    else {
      at = hold(next)
      if (before.width > 0) zoom((scale * now.width) / before.width, now)
    }
    show()
  }
  const up = (event: PointerEvent) => {
    if (!fingers.delete(event.pointerId) || fingers.size > 0) return
    if (scale === 1 && Math.abs(at.y) > 80 && event.type === 'pointerup') return onClose()
    if (scale === 1 && at.y !== 0) {
      at = { x: 0, y: 0 }
      return show(true)
    }
    if (start.hasMoved || event.type !== 'pointerup') return
    if (start.isBeside) return onClose()
    const isSecond = event.timeStamp - lastTap.time < 350 && apart(lastTap.place, start.place) < 40
    lastTap = { place: start.place, time: isSecond ? 0 : event.timeStamp }
    if (isSecond || event.pointerType === 'mouse') step(start.place)
  }
  const roll = (event: WheelEvent) => {
    event.preventDefault()
    zoom(scale * Math.exp(-event.deltaY / 400), { x: event.clientX, y: event.clientY })
    show()
  }
  const press = (event: KeyboardEvent) => {
    const { key, ctrlKey, metaKey } = event
    const by = { '+': 1.5, '=': 1.5, '-': 1 / 1.5 }[key]
    const [x, y] =
      { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[key] ?? []
    if (ctrlKey || metaKey || !(by || x !== undefined)) return
    event.preventDefault()
    const { left, top, width, height } = box.getBoundingClientRect()
    if (by) zoom(scale * by, { x: left + width / 2, y: top + height / 2 })
    else at = hold({ x: at.x + (x ?? 0) * 80, y: at.y + (y ?? 0) * 80 })
    show(true)
  }
  const fit = () => {
    at = hold(at)
    show()
  }

  const heard = new AbortController()
  const { signal } = heard
  box.addEventListener('pointerdown', down, { signal })
  box.addEventListener('pointermove', move, { signal })
  box.addEventListener('pointerup', up, { signal })
  box.addEventListener('pointercancel', up, { signal })
  box.addEventListener('wheel', roll, { signal, passive: false })
  addEventListener('resize', fit, { signal })
  addEventListener('keydown', press, { signal })
  return () => heard.abort()
}
