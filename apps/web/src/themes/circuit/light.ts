import type { Line, Point } from './lines.ts'

/*
 * Light that runs along the lines of the board. Only the narrow strips with the lines are drawn anew, and only while
 * something runs there. After a minute in which nobody touches the page it ends, like the airship that comes to rest.
 */

/** Pixels for each second, and how long the tail of a light is. */
const speed = 430
const tail = 84
/** Milliseconds from one story to the next, and how long all of it goes on. */
const pause = 620
const patience = 60_000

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
  /** Several leave together, and the lamp of the story only answers to the first one that arrives. */
  group: { hasArrived: boolean }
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
const shine = 11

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
    [0, 0.75],
    [0.18, 0.42],
    [0.42, 0.15],
    [0.7, 0.04],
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
  context.lineWidth = 2
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const { way, start } of runs) {
    const head = ((now - start) / 1000) * speed
    // Each stroke begins further ahead than the one before, so the light grows toward its head.
    context.globalAlpha = 0.32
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
  /** Whether nobody has read a story yet. Light runs there more often. */
  isUnread: (goal: number) => boolean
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

/** Lets light run over the board until the answer is called. */
export function lightUp(board: Board): () => void {
  // Finer than this, nobody sees a difference in something that moves so fast.
  const scale = Math.min(2, devicePixelRatio)
  const strips = stripsOf(board, scale)
  const goals = [...new Set(board.lines.map(({ goal }) => goal))].sort((a, b) => a - b)
  if (strips.length === 0) {
    board.onRest(true)
    return () => {}
  }
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let touchedAt = performance.now()
  let turn = 0
  let isSeen = true
  const canRun = () => isSeen && !document.hidden

  const show = (now: number) => {
    frame = 0
    for (const strip of strips) {
      const headOf = ({ start }: Run) => ((now - start) / 1000) * speed
      for (const run of strip.runs) {
        if (run.group.hasArrived || headOf(run) < run.way.length) continue
        run.group.hasArrived = true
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

  const send = (goal: number) => {
    const now = performance.now()
    const group = { hasArrived: false }
    for (const { ways, runs } of strips) {
      const own = ways.filter((way) => way.goal === goal)
      for (const [at, way] of own.entries()) {
        // Not every line has something to say each time.
        if (own.length > 3 && (at * 5 + turn * 3) % 7 > 3) continue
        runs.push({ ...way, group, start: now + ((at * 37 + turn * 53) % 5) * 45 })
      }
    }
    frame ||= requestAnimationFrame(show)
  }
  const next = () => {
    timer = undefined
    if (performance.now() - touchedAt > patience || !canRun()) {
      board.onRest(true)
      return
    }
    // The stories take turns. One that was read is left out every second time.
    const goal = goals[turn % goals.length] as number
    const isRead = !board.isUnread(goal)
    if (!isRead || Math.floor(turn / goals.length) % 2 === 0) send(goal)
    turn++
    timer = setTimeout(next, pause)
  }
  const touch = () => {
    touchedAt = performance.now()
    if (timer || !canRun()) return
    board.onRest(false)
    next()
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
  timer = setTimeout(next, 700)
  board.onRest(false)
  return () => {
    observer.disconnect()
    for (const { canvas } of strips) canvas.removeEventListener('contextrestored', paintAgain)
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    for (const event of events) removeEventListener(event, touch, { capture: true })
    document.removeEventListener('visibilitychange', touch)
  }
}
