import { hallLamps, rackLamps } from './lamps.ts'
import { busy, slow } from './rhythm.ts'

/*
 * Where everything stands in the hall. All of it is in meters from the eye: to the right, up and forward.
 */

export type Place = [right: number, up: number, forward: number]

/** The camera of one of the two pictures of the hall. */
export interface View {
  /** Width by height of the picture. */
  shape: number
  /** Where the aisle vanishes in it, from its upper left corner, in parts of it. */
  middle: [x: number, y: number]
  /** How large a meter is in it at a distance of one meter, in parts of it. */
  reach: [x: number, y: number]
}
export const wide: View = {
  shape: 16 / 9,
  middle: [0.87, 0.4],
  reach: [20 / 36, (20 / 36) * (16 / 9)],
}
/** For a phone. */
export const narrow: View = {
  shape: 828 / 1794,
  middle: [0.5, 0.17],
  reach: [(21 / 24) * (1794 / 828), 21 / 24],
}

/** How high the eye is above the floor. */
const tall = 1.32
/** From the middle of the aisle to the racks, and up to the ceiling and forward to the end. */
const [aisle, above, end] = [1.06, 1.42, 27.9]

const square = (a: Place, b: Place, c: Place, d: Place): Place[] => [a, b, c, c, b, d]

/** The floor, the ceiling, both rows of racks and the end of the hall, as triangles. */
export const walls = (() => {
  const near = 0.2
  /** A plane that goes along the aisle, between two edges. */
  const along = (a: [number, number], b: [number, number]) =>
    square([...a, near], [...b, near], [...a, end], [...b, end])
  return [
    along([-aisle, -tall], [aisle, -tall]),
    along([-aisle, above], [aisle, above]),
    along([-aisle, -tall], [-aisle, above]),
    along([aisle, -tall], [aisle, above]),
    square([-aisle, -tall, end], [aisle, -tall, end], [-aisle, above, end], [aisle, above, end]),
  ].flat(2)
})()

/** An open rack with routers in it. It takes the place of one in the picture and stands out from the row a little. */
export interface Rack {
  side: -1 | 1
  /** Where it begins. */
  near: number
  /** Which of the two racks on the sheet it is, and whether it is the other way round. */
  kind: 0 | 1
  isFlipped: boolean
}
const [width, height, pitch, out] = [0.6, 2.12, 0.606, 0.015]
/** The first ones that one could see have the number 5. The numbers that are missing are closed racks of the picture. */
const open = { left: [5, 6, 8, 9, 10, 12, 13, 15], right: [5, 7, 8, 10, 11, 12, 14, 15] }
const rowOf = (side: -1 | 1, numbers: number[]) =>
  numbers.map((number, at): Rack => {
    const near = number * pitch - 0.9
    return { side, near, kind: at % 2 === 0 ? 0 : 1, isFlipped: at % 4 > 1 }
  })
/** From far to near, because the near ones are drawn over the others. */
export const racks = [...rowOf(-1, open.left), ...rowOf(1, open.right)].sort(
  (a, b) => b.near - a.near,
)

/** A place on the front of a rack: across from its left edge and up, both from 0 to 1, and so far before it. */
function placeOn({ side, near, isFlipped }: Rack, across: number, up: number, before = 0): Place {
  // Whoever looks at the left row has the near edge of a rack to the left, and at the other row to the right.
  const far = side < 0 === isFlipped ? 1 - across : across
  return [side * (aisle - out - before), up * height - tall, near + far * width]
}

/**
 * A plane as triangles. Each corner is a place, where that is on the front of a rack, from 0 to 1, and the column of the
 * sheet that it shows.
 */
function plane(column: number, placeAt: (x: number, y: number) => Place, low = 0): number[] {
  const corner = (x: number, y: number) => [...placeAt(x, y), x, y, column]
  const [a, b, c, d] = [corner(0, low), corner(1, low), corner(0, 1), corner(1, 1)]
  return [a, b, c, c, b, d].flat()
}
export const openRacks = {
  /** Their images in the floor. */
  images: racks.flatMap((rack) =>
    plane(rack.kind * 2, (x, y) => {
      const [right, up, forward] = placeOn(rack, x, y)
      return [right, -2 * tall - up, forward]
    }),
  ),
  /** Their sides, which stand out from the row, and their fronts. */
  fronts: racks.flatMap((rack) => [
    ...plane(-1, (x, y) => [rack.side * (aisle - out * x), y * height - tall, rack.near]),
    ...plane(rack.kind * 2, (x, y) => placeOn(rack, x, y)),
  ]),
  /** The cables hang before the lamps. They end above the floor, or their ends would hang below the rack. */
  cables: racks.flatMap((rack) =>
    plane(rack.kind * 2 + 1, (x, y) => placeOn(rack, x, y, 0.04), 0.035),
  ),
}

export interface Lamp {
  place: Place
  /** Its color, as in the order of the letters. */
  color: number
  /** Across, in meters. */
  size: number
  isOn: (turn: number) => boolean
}
const colors = 'gabr'

/** The lamps of the picture, but not the ones that an open rack hides. */
const inRows = hallLamps
  .split(' ')
  .map((text, index): Lamp => {
    const [right = 0, up = 0, forward = 0] = text.split(',').map((part) => Number(part) / 1000)
    const place: Place = [right, up, forward]
    return {
      place,
      color: colors.indexOf(text.slice(-1)),
      size: 0.034,
      isOn: (turn) => slow(index, turn),
    }
  })
  .filter(
    ({ place: [right, , forward] }) =>
      !racks.some(
        (rack) => rack.side * right > 0 && forward > rack.near && forward < rack.near + width,
      ),
  )

const sheets = rackLamps.map((all) => all.split(' ').map((text) => text.split(',')))
const onRacks = racks.flatMap((rack, which) =>
  (sheets[rack.kind] ?? []).map(([x, y, kind = 'g'], index): Lamp => {
    const color = kind.toLowerCase()
    const lamp = index + which * 1000
    return {
      place: placeOn(rack, Number(x) / 1000 / width, Number(y) / 2100, 0.01),
      color: colors.indexOf(color),
      size: 0.022,
      isOn: (turn) => kind !== color || busy(lamp, turn),
    }
  }),
)
export const lamps = { inRows, onRacks }
