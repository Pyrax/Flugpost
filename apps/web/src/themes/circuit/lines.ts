/*
 * The lines on the board: from the pins of the chip to the stories around it. They bend by 45 degrees, keep their
 * distance and never cross, as on a real board. All numbers are CSS pixels.
 */

export type Point = readonly [x: number, y: number]

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

export interface Line {
  points: Point[]
  /** The place of its story among those around the chip. */
  goal: number
}

/** The picture of the chip in units of its own: how large it is, and how far its pins are apart. */
const chip = { width: 31.2, height: 22.2, pitch: 1.6, across: 16, down: 10 }

/** What a line needs beside the next one, and what the first one keeps to the chip and to the edge. */
const wide = { pitch: 9, edge: 16, bend: 9, pads: 11, most: 4 }
const narrow = { pitch: 6, edge: 5, bend: 6, pads: 10, most: 2 }
/** In a corner, a line that runs further outside begins to bend this much earlier for each step. */
const fan = 2 - Math.SQRT2

/** So much room the hole at the end of a short line needs. */
const hole = 4

const lengthOf = ([x1, y1]: Point, [x2, y2]: Point) => Math.hypot(x2 - x1, y2 - y1)

/** Goes from corner to corner and cuts off each of them by so much. Where the way is too short, it takes less. */
function bend(corners: Point[], cuts: number[]): Point[] {
  const ways = corners.slice(1).map((corner, at) => lengthOf(corners[at] as Point, corner))
  const wanted = [0, ...cuts, 0]
  const shares = ways.map((way, at) =>
    Math.min(1, way / ((wanted[at] ?? 0) + (wanted[at + 1] ?? 0) || 1)),
  )
  return corners.flatMap(([x, y], at) => {
    const cut = (wanted[at] ?? 0) * Math.min(shares[at - 1] ?? 1, shares[at] ?? 1)
    const [before, after] = [corners[at - 1], corners[at + 1]]
    if (!before || !after || cut < 0.5) return [[x, y]]
    return [before, after].map((to): Point => {
      const way = lengthOf([x, y], to)
      return [x + ((to[0] - x) * cut) / way, y + ((to[1] - y) * cut) / way]
    })
  })
}

const middle = (count: number, at: number) => at - (count - 1) / 2

/** The stories are to the right of the chip. Whoever wants the left side turns the whole board over. */
function toTheSide(box: Box, stories: { box: Box; goal: number }[]): Line[] {
  const unit = (box.right - box.left) / chip.width
  const { pitch, edge, bend: cut, pads, most } = wide
  const room = Math.min(...stories.map(({ box }) => box.left)) - box.right
  const each = Math.min(
    most,
    Math.floor(chip.down / stories.length),
    Math.floor((room - 2 * edge) / pitch) + 1,
  )
  if (each < 1) return []
  // The pins that are left over lie between those of the stories.
  const free = (chip.down - each * stories.length) / Math.max(1, stories.length - 1)
  const center = (box.top + box.bottom) / 2
  const ways = stories.flatMap(({ box: story, goal }, place) =>
    Array.from({ length: each }, (_, at) => {
      const pin = Math.floor(place * (each + free)) + at
      return {
        goal,
        from: center + middle(chip.down, pin) * chip.pitch * unit,
        to: (story.top + story.bottom) / 2 + middle(each, at) * pads,
        end: story.left,
      }
    }),
  )
  // Those that go up and those that go down never meet, so both begin beside the chip.
  const up = ways.filter(({ from, to }) => to < from)
  const down = ways.filter(({ from, to }) => to >= from).reverse()
  const steps = Math.max(up.length, down.length) - 1
  const step = Math.min(pitch, (room - 2 * edge) / Math.max(1, steps))
  const first = box.right + (room - steps * step) / 2
  return [up, down].flatMap((group) =>
    group.map(({ goal, from, to, end }, at) => {
      const lane = first + at * step
      const cuts = [cut + at * fan * step, cut + (group.length - 1 - at) * fan * step]
      return {
        goal,
        points: bend(
          [
            [box.right, from],
            [lane, from],
            [lane, to],
            [end, to],
          ],
          cuts,
        ),
      }
    }),
  )
}

/** The stories are below the chip and its headline. So the lines leave it at the bottom and run down along the left. */
function aroundTheText(box: Box, stories: { box: Box; goal: number }[]): Line[] {
  const unit = (box.right - box.left) / chip.width
  const { pitch, edge, bend: cut, pads, most } = narrow
  const room = Math.min(...stories.map(({ box }) => box.left))
  const lanes = Math.floor((room - 2 * edge) / pitch) + 1
  const each = Math.min(most, Math.floor(lanes / stories.length))
  if (each < 1) return []
  // The outermost line comes from the first pin and leads to the last story.
  const count = each * stories.length
  const start = (box.left + box.right) / 2 + middle(chip.across, 0) * chip.pitch * unit
  return [...stories].reverse().flatMap(({ box: story, goal }, place) =>
    Array.from({ length: each }, (_, at) => {
      const turn = place * each + at
      const pin = start + turn * chip.pitch * unit
      const lane = room - edge - (count - 1 - turn) * pitch
      const level = box.bottom + 4 + turn * pitch
      const to = story.top + 24 + (each - 1 - at) * pads
      const outer = cut + (count - 1 - turn) * fan * pitch
      return {
        goal,
        points: bend(
          [
            [pin, box.bottom],
            [pin, level],
            [lane, level],
            [lane, to],
            [story.left, to],
          ],
          [cut + turn * fan * pitch, outer, outer],
        ),
      }
    }),
  )
}

const turnBox = ({ left, right, ...box }: Box): Box => ({ ...box, left: -right, right: -left })

/** All lines of the board. `width` is that of the whole board, and the stories stand in the order of the page. */
export function linesOn(width: number, box: Box, stories: Box[]): Line[] {
  const all = stories
    .map((box, goal) => ({ box, goal }))
    .sort((one, other) => one.box.top - other.box.top)
  /** The same for the other side: turned over, solved there, and turned back. */
  const over = (move: number, solve: typeof toTheSide, some: typeof all): Line[] => {
    if (some.length === 0) return []
    const turn = (box: Box) => {
      const { left, right, ...rest } = turnBox(box)
      return { ...rest, left: left + move, right: right + move }
    }
    const turned = some.map(({ box, goal }) => ({ box: turn(box), goal }))
    return solve(turn(box), turned).map(({ points, goal }) => ({
      goal,
      points: points.map(([x, y]): Point => [move - x, y]),
    }))
  }
  const right = all.filter((story) => story.box.left >= box.right)
  const left = all.filter((story) => story.box.right <= box.left)
  // On a phone on its side, the second column begins beside the chip as well, but all of them are below it.
  const highest = Math.min(...all.map((story) => story.box.top))
  if (right.length + left.length > 0 && highest < box.bottom)
    return [...(right.length > 0 ? toTheSide(box, right) : []), ...over(0, toTheSide, left)]
  const first = Math.min(...all.map((story) => story.box.left))
  const last = Math.max(...all.map((story) => story.box.right))
  const near = all.filter((story) => story.box.left < first + 1)
  const far = all.filter((story) => story.box.right > last - 1 && !near.includes(story))
  return [...(near.length > 0 ? aroundTheText(box, near) : []), ...over(width, aroundTheText, far)]
}

/** How far it is from a point to a line. */
const distanceTo = ([x, y]: Point, { points }: Line) =>
  Math.min(
    ...points.slice(1).map(([x2, y2], at) => {
      const [x1, y1] = points[at] as Point
      const [dx, dy] = [x2 - x1, y2 - y1]
      const part = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)
      const near = Math.min(1, Math.max(0, part))
      return Math.hypot(x - x1 - near * dx, y - y1 - near * dy)
    }),
  )

/**
 * Pins that lead to no story end in the board right beside the chip: short lines, each with its hole at the end. Where
 * the board of that width has no room for them, or another line runs there, there are none.
 */
export function stubsOf(width: number, box: Box, lines: Line[]): Line[] {
  const unit = (box.right - box.left) / chip.width
  const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]
  const used = new Set(lines.map(({ points: [point] }) => point?.map(Math.round).join()))
  const stub = (from: Point, [dx, dy]: Point, at: number): Line => {
    const length = (at % 2 ? 1.1 : 0.45) * unit + 4
    return { goal: -1, points: [from, [from[0] + dx * length, from[1] + dy * length]] }
  }
  const across = Array.from({ length: chip.across }, (_, at) => {
    const pin = x + middle(chip.across, at) * chip.pitch * unit
    return [stub([pin, box.top], [0, -1], at), stub([pin, box.bottom], [0, 1], at)]
  })
  const down = Array.from({ length: chip.down }, (_, at) => {
    const pin = y + middle(chip.down, at) * chip.pitch * unit
    return [stub([box.left, pin], [-1, 0], at), stub([box.right, pin], [1, 0], at)]
  })
  return [...across, ...down]
    .flat()
    .filter(({ points: [point] }) => !used.has(point?.map(Math.round).join()))
    .filter(({ points }) => points.every(([x]) => x > hole && x < width - hole))
    .filter(({ points }) =>
      lines.every((line) => distanceTo(points.at(-1) as Point, line) > 2 * hole),
    )
}
