/*
 * The geometry of the globe. North is always up, so where it has turned to are two angles: the longitude and the latitude
 * in the middle of what one sees.
 */

/** A point on the earth, in degrees. */
export interface Spot {
  lat: number
  lon: number
}
export type Vector = [x: number, y: number, z: number]

/** How far away the eye is, in radii of the globe. The closer it is, the rounder everything looks. */
export const distance = 5

const { asin, atan2, cos, hypot, max, min, sin, sqrt } = Math
const degree = Math.PI / 180
export const between = (low: number, value: number, high: number) => min(high, max(low, value))
/** An angle as the shortest way there, between -180 and 180. */
export const shortest = (angle: number) => ((((angle + 180) % 360) + 360) % 360) - 180

/** On a ball with the radius 1: x to the right of London, y to the north pole and z to London itself. */
export const vectorOf = ({ lat, lon }: Spot): Vector => [
  cos(lat * degree) * sin(lon * degree),
  sin(lat * degree),
  cos(lat * degree) * cos(lon * degree),
]

/** From the earth to the eye, column by column as WebGL wants it. */
export function matrixOf({ lat, lon }: Spot): number[] {
  const [sl, cl, st, ct] = [
    sin(lon * degree),
    cos(lon * degree),
    sin(lat * degree),
    cos(lat * degree),
  ]
  return [cl, -sl * st, sl * ct, 0, ct, st, -sl, -cl * st, cl * ct]
}

/** Where a point is on the screen, in radii of the globe as one sees it, and whether it is on this side. */
export function project(spot: Spot, middle: Spot) {
  const m = matrixOf(middle)
  const v = vectorOf(spot)
  const along = (row: number) =>
    (m[row] ?? 0) * v[0] + (m[row + 3] ?? 0) * v[1] + (m[row + 6] ?? 0) * v[2]
  const z = along(2)
  const scale = sqrt(distance ** 2 - 1) / (distance - z)
  // From one to nothing just before the edge.
  return { x: along(0) * scale, y: along(1) * scale, seen: between(0, (z - 1 / distance) * 8, 1) }
}

/** The other way round: the vector to the eye from a point of the screen. Beside the globe, it is the nearest edge. */
function towards(x: number, y: number): Vector {
  const far = max(1, hypot(x, y) / 0.96)
  const tan = 1 / sqrt(distance ** 2 - 1)
  const [px, py] = [(x / far) * tan, (y / far) * tan]
  const long = 1 + px * px + py * py
  const reach = (distance - sqrt(max(0, distance ** 2 - long * (distance ** 2 - 1)))) / long
  return [px * reach, py * reach, distance - reach]
}

/** How the globe has to stand, so that a place is at this point of the screen. */
export function turnedTo(spot: Spot, x: number, y: number): Spot {
  const [vx, vy] = towards(x, y)
  const wide = asin(between(-0.97, vx / max(0.05, cos(spot.lat * degree)), 0.97))
  const [up, front] = [sin(spot.lat * degree), cos(spot.lat * degree) * cos(wide)]
  const tilt = atan2(up, front) - asin(between(-1, vy / hypot(up, front), 1))
  return { lat: between(-62, tilt / degree, 62), lon: shortest(spot.lon - wide / degree) }
}

/** Which place is in the zenith of the sun. A few minutes off, which nobody sees on a globe. */
export function sunAt(time: number): Spot {
  const days = time / 86_400_000 - 10957.5
  const mean = (357.529 + 0.98560028 * days) * degree
  const long = (280.459 + 0.98564736 * days + 1.915 * sin(mean) + 0.02 * sin(2 * mean)) * degree
  const lat = asin(sin(23.436 * degree) * sin(long)) / degree
  const right = atan2(cos(23.436 * degree) * sin(long), cos(long)) / degree
  return { lat, lon: shortest(right - (280.46062 + 360.98564737 * days)) }
}
