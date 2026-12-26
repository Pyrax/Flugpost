import { loop } from '../loop.ts'
import { flights } from './flights.ts'
import { type Maps, margin, painter } from './paint.ts'
import { project, type Spot, sunAt, turnedTo } from './sphere.ts'
import { turning } from './turning.ts'

/** What the globe shows. */
export interface View {
  places: Spot[]
  /** The one of them that it has turned to. Without one, it drifts on. */
  chosen: Spot | undefined
  /** Where the person is, or at least their time zone. */
  home: Spot | undefined
  /** Where on the globe the chosen place comes to lie, in its radii from the middle. */
  at: [x: number, y: number]
}

export interface Colors {
  ink: number[]
  rim: number[]
  bare: number[]
  isDark: boolean
}

export type Pin = ReturnType<typeof project>

/** How many seconds it stays where a hand has turned it. */
const patience = 5
const { hypot, min, round } = Math

/** Everything on the globe that moves, and how it goes on. */
function motion(start: Spot) {
  const turn = turning(start)
  const letters = flights()
  let view: View = { places: [], chosen: undefined, home: undefined, at: [0, 0] }
  let here = 0
  let isHere = false
  let wave = 0
  let isHeld = false
  /** Seconds until it turns back from where a hand has left it. */
  let free = 0
  /** So that the place is where nothing covers it. */
  const aim = () => view.chosen && turnedTo(view.chosen, ...view.at)

  return {
    turn,
    view: () => view,
    /** What to draw at this moment. */
    now: () => ({
      middle: turn.middle(),
      sun: sunAt(Date.now()),
      here,
      wave,
      home: view.home,
      ways: letters.ways(),
      // The chosen one lies above the others.
      pins: [...view.places.filter((place) => place !== view.chosen), view.chosen]
        .filter((at) => at !== undefined)
        .map((at) => ({ at, isChosen: at === view.chosen })),
    }),
    show(next: View): void {
      if (next.chosen !== view.chosen) free = 0
      view = next
      const { home } = next
      // What happens around the corner needs no letter.
      const isFar = ({ lat, lon }: Spot) => home && hypot(lat - home.lat, lon - home.lon) > 2
      letters.plan(next.places.filter(isFar), next.chosen)
    },
    /** The maps have come or gone. */
    unveil(isThere: boolean): void {
      isHere = isThere
      if (!isThere) here = 0
    },
    hold(): void {
      isHeld = true
    },
    letGo(): void {
      isHeld = false
      free = patience
    },
    settle(): void {
      turn.to(aim())
      if (!isHeld && free <= 0) turn.jump()
      letters.settle()
      here = isHere ? 1 : 0
      wave = 0
    },
    step(seconds: number, life: number): boolean {
      free = isHeld ? free : free - seconds
      if (!isHeld) turn.to(free > 0 ? undefined : aim())
      const isTurning = isHeld || turn.step(seconds, life)
      const isFlying = letters.step(seconds, life > 0)
      const isFading = isHere && here < 1
      if (isFading) here = min(1, here + seconds / 0.7)
      // The ring around the place goes out, and rests a little before the next one.
      const isOut = life > 0 || (wave > 0 && wave < 1)
      wave = isOut ? (wave + seconds / 1.7) % 1.7 : 0
      return isOut || isTurning || isFlying || isFading || free > 0
    },
  }
}

/** The globe on its canvas. There is none where the browser or the graphics chip cannot draw it. */
export function createStage(start: Spot) {
  const canvas = document.createElement('canvas')
  const brush = painter(canvas)
  if (!brush) return undefined
  const all = motion(start)
  let colors: Colors = { ink: [1, 1, 1], rim: [0, 0, 0], bare: [0.5, 0.5, 0.5], isDark: true }
  let maps: Maps | undefined
  let onDraw: (pin: Pin | undefined) => void = () => {}

  const draw = () => {
    const now = all.now()
    const { chosen } = all.view()
    brush.draw({ ...colors, ...now })
    onDraw(chosen && project(chosen, now.middle))
  }
  const run = loop(canvas, {
    draw,
    step: all.step,
    settle: all.settle,
    resize(share) {
      const side = round(canvas.clientWidth * min(devicePixelRatio, 2) * share)
      if (side === 0 || side === canvas.width) return
      canvas.width = side
      canvas.height = side
      draw()
    },
  })

  const showMaps = async () => {
    const wanted = maps
    all.unveil(false)
    await brush.show(wanted)
    if (maps !== wanted || !wanted) return
    all.unveil(true)
    run.start()
  }
  canvas.addEventListener('webglcontextlost', (event) => event.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => {
    brush.restore()
    void showMaps().catch(() => {})
    draw()
  })
  const radius = () => canvas.clientWidth / 2 / margin

  return {
    canvas,
    wake: run.wake,
    resize: run.resize,
    show(next: View): void {
      all.show(next)
      run.start()
    },
    paint(next: Colors, nextMaps: Maps | undefined): void {
      colors = next
      if (JSON.stringify(maps) !== JSON.stringify(nextMaps)) {
        maps = nextMaps
        // Without a connection, the lines of the globe have to do until the next visit.
        showMaps().catch(() => {
          if (maps === nextMaps) maps = undefined
        })
      }
      draw()
      run.start()
    },
    /** `draws` hears of each picture where the chosen place is in it. */
    begin(draws: typeof onDraw): void {
      onDraw = draws
      run.resize()
      draw()
      run.begin()
    },
    end: run.end,
    /** A hand takes the globe. `x` and `y` are how far it has moved, in pixels. */
    drag(x: number, y: number): void {
      const degrees = 57.3 / radius()
      const { lat, lon } = all.turn.middle()
      all.hold()
      all.turn.hold({ lon: lon - x * degrees, lat: lat + y * degrees })
      run.wake()
    },
    /** It lets go, and the globe runs on with this many pixels per second. */
    drop(x: number, y: number): void {
      const degrees = 57.3 / radius()
      all.letGo()
      all.turn.release({ lon: -x * degrees, lat: y * degrees })
      run.wake()
    },
    /** Which place is here, in pixels from the upper left corner. */
    placeAt(x: number, y: number, reach: number): Spot | undefined {
      const middle = all.turn.middle()
      const [nearest] = all
        .view()
        .places.map((place) => ({ place, ...project(place, middle) }))
        .filter(({ seen }) => seen > 0.3)
        .map((it) => ({
          place: it.place,
          off: hypot(x / radius() - margin - it.x, margin - y / radius() - it.y) * radius(),
        }))
        .sort((a, b) => a.off - b.off)
      return nearest && nearest.off < reach ? nearest.place : undefined
    },
    leave(): void {
      run.end()
      brush.leave()
      canvas.remove()
    },
  }
}
export type Stage = NonNullable<ReturnType<typeof createStage>>
