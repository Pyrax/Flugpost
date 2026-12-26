import { expect, test } from 'vitest'
import { beat, dimAt } from '../src/themes/data-center/rhythm.ts'
import { type Lamp, lamps, openRacks, racks, walls } from '../src/themes/data-center/stands.ts'

const second = Math.round(1000 / beat)
const hour = 3600 * second
const turns = (count: number) => Array.from({ length: count }, (_, at) => at + 1)

/** How often the light goes out and comes back within any one second. */
function flashes(values: number[]): number {
  const changes = values.map((value, at) => at > 0 && value > 0 !== (values[at - 1] ?? 0) > 0)
  let most = 0
  for (let at = 0; at + second <= values.length; at++)
    most = Math.max(most, changes.slice(at, at + second).filter(Boolean).length / 2)
  return most
}

test('the light fails now and then, and never so fast that it could hurt someone', () => {
  const light = turns(hour).map(dimAt)
  // WCAG 2.3.1 allows three flashes a second.
  expect(flashes(light)).toBeLessThanOrEqual(3)
  const share = light.filter((dim) => dim > 0).length / light.length
  expect(share).toBeGreaterThan(0.01)
  expect(share).toBeLessThan(0.03)
  // Every spell ends in light, also the one in the last beats of a round.
  let dark = 0
  for (const dim of light) {
    dark = dim > 0 ? dark + 1 : 0
    expect(dark).toBeLessThanOrEqual(3)
  }
})

/** How many of the lamps are on with every beat of a minute, and how many change from one beat to the next. */
function watch(lamps: Lamp[]) {
  const minute = turns(60 * second)
  const on = minute.map((turn) => lamps.filter((lamp) => lamp.isOn(turn)).length / lamps.length)
  const changes = lamps.flatMap((lamp) =>
    minute.filter((turn) => lamp.isOn(turn) !== lamp.isOn(turn - 1)),
  )
  const share = changes.length / 60 / lamps.length
  return { least: Math.min(...on), most: Math.max(...on), share }
}

test('the routers work and the hall is quiet', () => {
  const each = lamps.onRacks.length / racks.length
  expect(watch(lamps.inRows).share).toBeLessThan(0.2)
  expect(watch(lamps.onRacks).share).toBeGreaterThan(0.2)
  expect(watch(lamps.onRacks).share).toBeLessThan(1)
  // Each lamp of an open rack counts for about a four hundredth of it, so no beat changes a whole rack.
  expect(each).toBeGreaterThan(300)
  for (const some of [lamps.inRows, lamps.onRacks]) {
    const { least, most } = watch(some)
    expect(least).toBeGreaterThan(0.3)
    expect(most).toBeLessThan(0.95)
  }
})

const wallAt = Math.max(...walls.filter((_, at) => at % 3 === 0))

test('the open racks stand in the rows, 1.5 cm in front of the others', () => {
  const { images, fronts, cables } = openRacks
  // Each rack has an image in the floor, a side and a front, and cables. A corner takes six numbers.
  expect([images, fronts, cables].map((all) => all.length / racks.length / 36)).toEqual([1, 2, 1])
  const rights = fronts.filter((_, at) => at % 6 === 0).map(Math.abs)
  expect(wallAt - Math.min(...rights)).toBeCloseTo(0.015)
  expect(wallAt - Math.max(...rights)).toBeCloseTo(0)
  // From far to near, because the near ones are drawn over the others, and none of them in the place of another.
  const near = racks.map((rack) => rack.near)
  expect(near).toEqual([...near].sort((a, b) => b - a))
  expect(new Set(racks.map((rack) => rack.side * rack.near)).size).toBe(racks.length)
})

test('every lamp has a place on a rack', () => {
  const floor = Math.min(...walls.filter((_, at) => at % 3 === 1))
  const isOn = ([right, , forward]: Lamp['place']) =>
    racks.some((rack) => {
      const across = forward - rack.near
      return right * rack.side > 0 && across > 0 && across < 0.6
    })
  for (const { place } of [...lamps.inRows, ...lamps.onRacks]) {
    expect(wallAt - Math.abs(place[0])).toBeGreaterThan(-0.05)
    expect(wallAt - Math.abs(place[0])).toBeLessThan(0.05)
    expect(place[1]).toBeGreaterThan(floor)
    expect(place[1]).toBeLessThan(floor + 2.12)
  }
  expect(lamps.onRacks.every(({ place }) => isOn(place))).toBe(true)
  // One would see a lamp of the picture shine through an open rack.
  expect(lamps.inRows.some(({ place }) => isOn(place))).toBe(false)
})
