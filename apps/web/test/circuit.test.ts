import { expect, test } from 'vitest'
import { inTurns, pieceOf, wayOf } from '../src/themes/circuit/light.ts'
import { type Box, linesOn, type Point, stubsOf } from '../src/themes/circuit/lines.ts'

const boxOf = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

/** Boards as they are on a large screen, on a small laptop, on phones and with fewer stories. */
const large = { width: 1440, chip: boxOf(426, 74, 589, 419), text: boxOf(426, 531, 589, 200) }
const small = { width: 1024, chip: boxOf(303, 58, 419, 298), text: boxOf(303, 395, 419, 220) }
const phone = { width: 412, chip: boxOf(10, 18, 393, 279), text: boxOf(30, 321, 353, 197) }
const boards = {
  'a large screen': {
    ...large,
    stories: [
      boxOf(43, 71, 287, 263),
      boxOf(1110, 71, 287, 263),
      boxOf(43, 472, 287, 263),
      boxOf(1110, 472, 287, 263),
    ],
  },
  'a large screen with long titles': {
    ...large,
    stories: [
      boxOf(43, 20, 287, 420),
      boxOf(1110, 71, 287, 263),
      boxOf(43, 480, 287, 300),
      boxOf(1110, 372, 287, 463),
    ],
  },
  'a large screen with three stories': {
    ...large,
    stories: [boxOf(43, 71, 287, 263), boxOf(1110, 71, 287, 263), boxOf(43, 472, 287, 263)],
  },
  'a small laptop': {
    ...small,
    stories: [
      boxOf(31, 50, 204, 239),
      boxOf(789, 50, 204, 239),
      boxOf(31, 385, 204, 239),
      boxOf(789, 373, 204, 262),
    ],
  },
  'a phone': {
    ...phone,
    stories: [
      boxOf(30, 541, 169, 216),
      boxOf(213, 541, 169, 216),
      boxOf(30, 772, 169, 216),
      boxOf(213, 772, 169, 216),
    ],
  },
  'a phone on its side': {
    width: 800,
    chip: boxOf(48, 32, 347, 247),
    text: boxOf(439, 53, 313, 205),
    stories: [
      boxOf(48, 313, 345, 295),
      boxOf(407, 313, 345, 295),
      boxOf(48, 622, 345, 295),
      boxOf(407, 622, 345, 295),
    ],
  },
  'a tablet': {
    width: 768,
    chip: boxOf(28, 31, 712, 507),
    text: boxOf(52, 576, 664, 152),
    stories: [
      boxOf(48, 751, 329, 286),
      boxOf(391, 751, 329, 286),
      boxOf(48, 1051, 329, 286),
      boxOf(391, 1051, 329, 286),
    ],
  },
  'a phone with large letters': {
    ...phone,
    stories: [0, 1, 2, 3].map((at) => boxOf(30, 541 + at * 330, 353, 316)),
  },
  'a phone with one story': { ...phone, stories: [boxOf(30, 541, 169, 216)] },
}
const cases = Object.entries(boards).map(([name, board]) => ({ name, ...board }))

type Piece = readonly [Point, Point]
const piecesOf = (points: Point[]): Piece[] =>
  points.slice(1).map((point, at) => [points[at] as Point, point])

/** How far a point is from a piece of a line. */
function distance([x, y]: Point, [[x1, y1], [x2, y2]]: Piece): number {
  const [dx, dy] = [x2 - x1, y2 - y1]
  const part = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1)
  const at = Math.min(1, Math.max(0, part))
  return Math.hypot(x - x1 - at * dx, y - y1 - at * dy)
}
/** Points along a line, two pixels apart. */
const steps = (points: Point[]): Point[] => {
  const way = wayOf({ points })
  return Array.from({ length: Math.ceil(way.length / 2) }, (_, at) =>
    pieceOf(way, at * 2, way.length).at(0),
  ).filter((point) => point !== undefined)
}
const isIn = ([x, y]: Point, { left, top, right, bottom }: Box) =>
  x > left && x < right && y > top && y < bottom

test.each(cases)('every story has lines from the chip on $name', ({ width, chip, stories }) => {
  const lines = linesOn(width, chip, stories)
  expect([...new Set(lines.map(({ goal }) => goal))].sort()).toEqual(stories.map((_, at) => at))
  for (const { points, goal } of lines) {
    const [first, last] = [points[0], points.at(-1)] as [Point, Point]
    const story = stories[goal] as Box
    const isOnChip = [chip.left, chip.right].includes(first[0]) || first[1] === chip.bottom
    expect(isOnChip).toBe(true)
    expect([story.left, story.right]).toContain(last[0])
    expect(last[1]).toBeGreaterThan(story.top)
    expect(last[1]).toBeLessThan(story.bottom)
  }
})

test.each(cases)('lines keep their distance on $name', ({ width, chip, stories }) => {
  const lines = linesOn(width, chip, stories)
  const near = lines.flatMap((line, at) =>
    lines
      .slice(at + 1)
      .filter((other) =>
        steps(line.points).some((point) =>
          piecesOf(other.points).some((piece) => distance(point, piece) < 3.4),
        ),
      )
      .map((other) => [line, other]),
  )
  expect(near).toEqual([])
})

test.each(cases)('lines cover nothing on $name', ({ width, chip, text, stories }) => {
  const lines = linesOn(width, chip, stories)
  for (const { points } of lines)
    for (const point of steps(points)) {
      expect(point[0]).toBeGreaterThan(1)
      expect(point[0]).toBeLessThan(width - 1)
      for (const box of [chip, text, ...stories]) expect(isIn(point, box)).toBe(false)
    }
  for (const { points } of stubsOf(width, chip, lines)) {
    for (const [x] of points) expect(x > 0 && x < width).toBe(true)
    const hole = points.at(-1) as Point
    for (const line of lines)
      for (const piece of piecesOf(line.points)) expect(distance(hole, piece)).toBeGreaterThan(6)
  }
})

test.each(cases)('lines only bend by 45 degrees on $name', ({ width, chip, stories }) => {
  for (const { points } of linesOn(width, chip, stories))
    for (const [[x1, y1], [x2, y2]] of piecesOf(points)) {
      const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI
      const rest = Math.abs(angle / 45 - Math.round(angle / 45))
      expect(Math.hypot(x2 - x1, y2 - y1) < 0.6 || rest < 0.02).toBe(true)
    }
})

test('a board without room for lines has none', () => {
  const { chip, stories } = boards['a phone']
  const wide = stories.map((story) => ({
    ...story,
    left: story.left - 26,
    right: story.right + 26,
  }))
  expect(linesOn(412, chip, wide)).toEqual([])
})

test('light follows the bends of its line', () => {
  const way = wayOf({
    points: [
      [0, 0],
      [10, 0],
      [10, 20],
    ],
  })
  expect(way.length).toBe(30)
  expect(pieceOf(way, 5, 15)).toEqual([
    [5, 0],
    [10, 0],
    [10, 5],
  ])
  expect(pieceOf(way, -20, 4)).toEqual([
    [0, 0],
    [4, 0],
  ])
  expect(pieceOf(way, 30, 40)).toEqual([])
})

test('light goes to every story before one of them gets the next, and over each line once', () => {
  const ways = [2, 2, 2, 0, 0, 1].map((goal, at) => ({ goal, at }))
  expect(inTurns(ways).map(({ goal, at }) => `${goal}${at}`)).toEqual([
    '03',
    '15',
    '20',
    '04',
    '21',
    '22',
  ])
})
