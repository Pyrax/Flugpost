import { loop } from '../loop.ts'
import { type Look, painter } from './paint.ts'
import { beat, dimAt } from './rhythm.ts'

const { floor, hypot, min, round, sin, sqrt } = Math

/** Dots on a large screen. There is haze in the hall, and more of them would only take power. */
const most = 4_000_000

/** Where the eye is in the hall. It follows the mouse and the page, and sways a little like someone who stands there. */
function walk() {
  let seconds = 0
  let life = 0
  let right = 0
  let up = 0
  let forward = 0
  const wish = { right: 0, up: 0, forward: 0 }
  return {
    wish,
    turn: () => floor((seconds * 1000) / beat),
    /** Whether it is where it wants to be, and only sways. */
    isThere: () =>
      hypot(wish.right * life - right, wish.up * life - up, wish.forward - forward) < 0.002,
    eye: (): [number, number, number] => [
      right + life * 0.05 * sin(seconds / 2.9),
      up + life * 0.018 * sin(seconds / 2.1),
      forward,
    ],
    step(passed: number, nextLife: number): void {
      seconds += passed
      // It begins softly, also after a rest.
      life = min(nextLife, life + passed / 2)
      const share = min(1, passed * 3)
      right += (wish.right * life - right) * share
      up += (wish.up * life - up) * share
      forward += (wish.forward - forward) * min(1, passed * 9)
    },
    /** All of it, without any time. */
    rest(): void {
      seconds = 0
      life = 0
      right = 0
      up = 0
      forward = 0
    },
  }
}

/** The hall as a scene in which one can look around. There is none where the browser or the chip cannot draw it. */
function createHall(canvas: HTMLCanvasElement) {
  const brush = painter(canvas)
  if (!brush) return undefined
  const me = walk()
  let look: Look | undefined
  /** It moves as soon as its pictures are there, and as long as someone looks at it. */
  const need = { isReady: false, isLive: false, isSeen: true }
  let isMoving = false
  let shown = -1
  /** It sways by a tenth of a dot from one picture to the next, so every second one does. */
  let isSpared = false

  const draw = () => {
    if (brush.draw({ eye: me.eye(), dim: dimAt(me.turn()) })) canvas.dataset.here = ''
  }
  const run = loop(canvas, {
    draw: () => isSpared || draw(),
    scrolls: true,
    step(passed, life) {
      me.step(passed, life)
      const turn = me.turn()
      const goesOn = life > 0 || dimAt(turn) > 0 || !me.isThere()
      isSpared = goesOn && !isSpared && me.isThere() && turn === shown
      if (turn !== shown) brush.blink(turn)
      shown = turn
      return goesOn
    },
    settle() {
      isSpared = false
      me.rest()
      shown = 0
      brush.blink(0)
    },
    resize(share) {
      const { clientWidth, clientHeight } = canvas
      const area = clientWidth * clientHeight
      if (!area) return
      const dense = share * min(devicePixelRatio, 2, sqrt(most / area))
      const [width, height] = [round(clientWidth * dense), round(clientHeight * dense)]
      // To set them empties the canvas, even if they are the same.
      if (width !== canvas.width) canvas.width = width
      if (height !== canvas.height) canvas.height = height
      brush.measure()
      draw()
    },
  })
  const check = (news: Partial<typeof need>) => {
    Object.assign(need, news)
    const should = need.isReady && need.isLive && need.isSeen
    if (should === isMoving) return
    isMoving = should
    if (should) run.begin()
    else run.end()
  }
  const show = async () => {
    const wanted = look
    if (!wanted) return
    delete canvas.dataset.here
    check({ isReady: false })
    await brush.show(wanted)
    if (look !== wanted) return
    brush.blink(me.turn())
    run.resize()
    check({ isReady: true })
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    delete canvas.dataset.here
  })
  canvas.addEventListener('webglcontextrestored', () => {
    brush.restore()
    show().catch(() => {})
  })

  const onPoint = ({ pointerType, clientX, clientY }: PointerEvent) => {
    if (pointerType !== 'mouse') return
    me.wish.right = (clientX / innerWidth - 0.6) * 0.3
    me.wish.up = (0.5 - clientY / innerHeight) * 0.12
    if (isMoving && !run.isStill()) run.wake()
  }
  const onScroll = ({ target }: Event) => {
    if (!(target instanceof Element && target.matches('.home'))) return
    me.wish.forward = min(1, target.scrollTop / innerHeight) * 1.3
    // On a phone, the rack with the stories covers the hall below the screen.
    const last = target.querySelector(look?.isNarrow ? '.screen' : '.deck')
    check({ isSeen: !last || last.getBoundingClientRect().bottom > 0 })
  }

  return {
    resize: run.resize,
    paint(next: Look): void {
      if (JSON.stringify(look) === JSON.stringify(next)) return
      look = next
      // Without a connection, the picture behind it has to do until the next visit.
      show().catch(() => {
        if (look === next) look = undefined
      })
    },
    /** Whether anything moves. Otherwise it is a picture. */
    live(isLive: boolean): void {
      check({ isLive })
      if (isLive) {
        addEventListener('pointermove', onPoint, { passive: true })
        document.addEventListener('scroll', onScroll, { capture: true, passive: true })
      } else {
        removeEventListener('pointermove', onPoint)
        document.removeEventListener('scroll', onScroll, { capture: true })
      }
    },
    leave(): void {
      this.live(false)
      brush.leave()
      canvas.remove()
    },
  }
}
export type Hall = NonNullable<ReturnType<typeof createHall>>

/** Some graphics chips can do less than they say. */
export function openHall(canvas: HTMLCanvasElement): Hall | undefined {
  try {
    return createHall(canvas)
  } catch {
    return undefined
  }
}
