import type { Line, Point } from './lines.ts'

/*
 * Light that runs along the lines of the board: a weak one every few seconds, so that it does not disturb anybody who
 * looks at a photo. Once it was on every line there is a break, and a longer one after each round. After a minute in
 * which nobody touches the page it ends, like the airship that comes to rest. Only the narrow strips with the lines are
 * drawn anew, and only while something runs there.
 */

/** Pixels for each second, and how long the tail of a light is. */
const speed = 250
const tail = 72
/** Milliseconds from one light to the next, and how long all of it goes on without a touch. */
const pause = 2400
const patience = 60_000
/** Seconds without any light after each round over all lines. The last break comes again and again. */
const breaks = [10, 20, 40, 90]
/** Only loading the page begins anew. Whoever comes back from an article finds the board as it would be without that. */
const round = { turn: 0, breaks: 0, until: 0 }

/** How far it is from the start of a line to each of its points. */
interface Way {
  points: Point[]
  marks: number[]
  length: number
}
/** A light on its way to a story. */
interface Run {
  way: Way
  goal: number
  start: number
  hasArrived: boolean
}

export function wayOf({ points }: Pick<Line, 'points'>): Way {
  const marks = [0]
  for (let at = 1; at < points.length; at++) {
    const [[x1, y1], [x2, y2]] = points.slice(at - 1, at + 1) as [Point, Point]
    marks.push((marks[at - 1] ?? 0) + Math.hypot(x2 - x1, y2 - y1))
  }
  return { points, marks, length: marks.at(-1) ?? 0 }
}

/** A piece of a line, with all corners in it. */
export function pieceOf({ points, marks, length }: Way, from: number, to: number): Point[] {
  const [start, end] = [Math.max(0, from), Math.min(length, to)]
  if (start >= end) return []
  const place = (way: number): Point => {
    const next = Math.max(
      1,
      marks.findIndex((mark) => mark >= way),
    )
    const [[x1, y1], [x2, y2]] = points.slice(next - 1, next + 1) as [Point, Point]
    const [before = 0, after = 1] = marks.slice(next - 1, next + 1)
    const part = (way - before) / (after - before || 1)
    return [x1 + (x2 - x1) * part, y1 + (y2 - y1) * part]
  }
  const corners = points.filter((_, at) => (marks[at] ?? 0) > start && (marks[at] ?? 0) < end)
  return [place(start), ...corners, place(end)]
}

/** One strip of the board with lines in it. */
interface Strip {
  canvas: HTMLCanvasElement
  context: CanvasRenderingContext2D
  color: string
  halo: HTMLCanvasElement
  left: number
  top: number
  ways: { way: Way; goal: number }[]
  runs: Run[]
  isEmpty: boolean
}

/** The light goes out toward its end in so many steps. */
const steps = 7
/** How far the head of a light shines on the board around it. */
const shine = 9

/** The soft light around a head, painted once and then only copied. */
function haloOf(color: string, scale: number): HTMLCanvasElement {
  const halo = document.createElement('canvas')
  const middle = shine * scale
  halo.width = halo.height = middle * 2
  const context = halo.getContext('2d')
  if (!context) return halo
  const light = context.createRadialGradient(middle, middle, 0, middle, middle, middle)
  // As light does, it gets weaker fast at first and then slowly.
  for (const [place, alpha] of [
    [0, 0.5],
    [0.18, 0.28],
    [0.42, 0.1],
    [0.7, 0.03],
    [1, 0],
  ] as const)
    light.addColorStop(place, `rgb(0 0 0 / ${alpha})`)
  context.fillStyle = light
  context.fillRect(0, 0, halo.width, halo.height)
  context.globalCompositeOperation = 'source-in'
  context.fillStyle = color
  context.fillRect(0, 0, halo.width, halo.height)
  return halo
}

function draw(strip: Strip, now: number, scale: number): void {
  const { context, canvas, color, halo, left, top, runs } = strip
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale)
  context.strokeStyle = color
  context.lineWidth = 1.75
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const { way, start } of runs) {
    const head = ((now - start) / 1000) * speed
    // Each stroke begins further ahead than the one before, so the light grows toward its head.
    context.globalAlpha = 0.17
    for (let step = 0; step < steps; step++) {
      const [first, ...others] = pieceOf(way, head - tail * (1 - step / steps) ** 1.6, head)
      if (!first) break
      context.beginPath()
      context.moveTo(...first)
      for (const point of others) context.lineTo(...point)
      context.stroke()
    }
    const [end] = pieceOf(way, head - 1, head).slice(-1)
    if (!end || head > way.length) continue
    context.globalAlpha = 1
    context.drawImage(halo, end[0] - shine, end[1] - shine, shine * 2, shine * 2)
  }
}

interface Board {
  /** One canvas for the lines on each side. */
  canvases: HTMLCanvasElement[]
  lines: Line[]
  /** Someone sees how the light arrives at a story. */
  onArrival: (goal: number) => void
  /** Whether the board rests. */
  onRest: (isResting: boolean) => void
}

/** Puts each canvas around the lines of its side. */
function stripsOf({ canvases, lines }: Board, scale: number): Strip[] {
  const width = canvases[0]?.parentElement?.offsetWidth ?? 0
  return canvases.flatMap((canvas, side) => {
    const own = lines.filter(({ points }) => Number((points.at(-1)?.[0] ?? 0) > width / 2) === side)
    const points = own.flatMap(({ points }) => points)
    const context = canvas.getContext('2d')
    canvas.hidden = points.length === 0
    if (!context || points.length === 0) return []
    const left = Math.floor(Math.min(...points.map(([x]) => x)) - shine)
    const top = Math.floor(Math.min(...points.map(([, y]) => y)) - shine)
    const right = Math.ceil(Math.max(...points.map(([x]) => x)) + shine)
    const bottom = Math.ceil(Math.max(...points.map(([, y]) => y)) + shine)
    canvas.width = Math.round((right - left) * scale)
    canvas.height = Math.round((bottom - top) * scale)
    Object.assign(canvas.style, {
      left: `${left}px`,
      top: `${top}px`,
      width: `${right - left}px`,
      height: `${bottom - top}px`,
    })
    const { color } = getComputedStyle(canvas)
    const ways = own.map((line) => ({ way: wayOf(line), goal: line.goal }))
    const halo = haloOf(color, scale)
    return [{ canvas, context, color, halo, left, top, ways, runs: [], isEmpty: true }]
  })
}

/** Each line once. The stories take turns, so all of them have had one light before the first gets its second. */
export function inTurns<T extends { goal: number }>(ways: T[]): T[] {
  const place = (way: T) => ways.filter(({ goal }) => goal === way.goal).indexOf(way)
  return ways.toSorted((one, other) => place(one) - place(other) || one.goal - other.goal)
}

/** Lets light run over the board until the answer is called. */
export function lightUp(board: Board): () => void {
  // Finer than this, nobody sees a difference in something that moves so fast.
  const scale = Math.min(2, devicePixelRatio)
  const strips = stripsOf(board, scale)
  const order = inTurns(strips.flatMap((strip) => strip.ways.map((way) => ({ ...way, strip }))))
  if (strips.length === 0) {
    board.onRest(true)
    return () => {}
  }
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let touchedAt = performance.now()
  let isSeen = true
  const canRun = () => isSeen && !document.hidden

  const show = (now: number) => {
    frame = 0
    for (const strip of strips) {
      const headOf = ({ start }: Run) => ((now - start) / 1000) * speed
      for (const run of strip.runs) {
        if (run.hasArrived || headOf(run) < run.way.length) continue
        run.hasArrived = true
        board.onArrival(run.goal)
      }
      strip.runs = strip.runs.filter((run) => headOf(run) < run.way.length + tail)
      if (strip.runs.length === 0 && strip.isEmpty) continue
      strip.isEmpty = strip.runs.length === 0
      draw(strip, now, scale)
    }
    // While an article opens, all power goes into its movement, see glide.ts.
    const isLeaving = document.documentElement.dataset.glide === 'in'
    if (!isLeaving && strips.some(({ isEmpty }) => !isEmpty)) frame = requestAnimationFrame(show)
  }

  const next = () => {
    timer = undefined
    const now = performance.now()
    if (round.turn >= order.length) {
      const seconds = breaks[Math.min(round.breaks, breaks.length - 1)] ?? 0
      Object.assign(round, { turn: 0, breaks: round.breaks + 1, until: now + seconds * 1000 })
    }
    const isBreak = now < round.until
    const isOver = now - touchedAt > patience || !canRun()
    board.onRest(isBreak || isOver)
    if (isBreak) timer = setTimeout(next, round.until - now)
    if (isBreak || isOver) return
    const { strip, way, goal } = order[round.turn++] as (typeof order)[number]
    strip.runs.push({ way, goal, start: now, hasArrived: false })
    frame ||= requestAnimationFrame(show)
    timer = setTimeout(next, pause)
  }
  const touch = () => {
    touchedAt = performance.now()
    if (!timer && canRun()) next()
  }
  const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'scroll'] as const
  for (const event of events) addEventListener(event, touch, { capture: true, passive: true })
  document.addEventListener('visibilitychange', touch)
  // Nothing has to run on a board that was scrolled away.
  const observer = new IntersectionObserver((entries) => {
    isSeen = Boolean(entries.at(-1)?.isIntersecting)
    if (isSeen) touch()
  })
  // When the graphics card starts anew, the browser empties every canvas.
  const paintAgain = () => {
    for (const strip of strips) strip.halo = haloOf(strip.color, scale)
  }
  for (const { canvas } of strips) {
    observer.observe(canvas.parentElement as Element)
    canvas.addEventListener('contextrestored', paintAgain)
  }
  // Someone may be on the way back from an article, and its photo has to land first.
  const wait = round.until - performance.now()
  timer = setTimeout(next, Math.max(700, wait))
  board.onRest(wait > 0)
  return () => {
    observer.disconnect()
    for (const { canvas } of strips) canvas.removeEventListener('contextrestored', paintAgain)
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    for (const event of events) removeEventListener(event, touch, { capture: true })
    document.removeEventListener('visibilitychange', touch)
  }
}
