import { expect, test } from 'vitest'
import { homeOf, placeOf } from '../src/themes/globe/places.ts'
import { project, sunAt, turnedTo } from '../src/themes/globe/sphere.ts'
import { turning } from '../src/themes/globe/turning.ts'

test.each([
  ['Night trains return to Vienna', 'en', 'Vienna'],
  ['New York counts its rats', 'en', 'New York'],
  ['IRAN: talks begin again', 'en', 'Iran'],
  ['What the White House wants', 'en', 'Washington'],
  ['German railways are late', 'en', 'Germany'],
  ['Côte d’Ivoire wins the cup', 'en', 'Côte d’Ivoire'],
  ['Berlins Brücken bröckeln', 'de', 'Berlin'],
  ['Regen in Köln', 'de', 'Köln'],
  ['US-Senator tritt zurück', 'de', 'US'],
  ['Le Royaume-Uni vote', 'fr', 'Royaume-Uni'],
  ['東京で地震', 'ja', '東京'],
  ['Turkeys are cheaper this year', 'en', 'Turkey'],
  ['Join us in the garden', 'en', undefined],
  ['Michael Jordan plays again', 'en', undefined],
  ['Apple shows a phone', 'en', undefined],
])('finds the place in “%s”', (title, lang, name) => {
  expect(placeOf(title, '', lang)?.name).toBe(name)
})

test('looks below the title only when that names no place', () => {
  expect(placeOf('A bridge falls', 'It happened in Genoa.', 'en')?.name).toBe('Genoa')
  expect(placeOf('A bridge falls in Lisbon', 'As in Genoa.', 'en')?.name).toBe('Lisbon')
})

test('knows the city of a time zone, and does without one', () => {
  expect(homeOf('Europe/Berlin')).toMatchObject({ name: 'Berlin' })
  expect(homeOf('America/New_York')).toMatchObject({ name: 'New York' })
  expect(homeOf('Etc/UTC')).toBeUndefined()
})

test.each([
  { lat: 35, lon: 135.8 },
  { lat: -33.9, lon: 151.2 },
  { lat: 0, lon: 179.9 },
])('turns a place to where it can be seen', (place) => {
  const { x, y, seen } = project(place, turnedTo(place, -0.2, 0.3))
  expect([x, y]).toEqual([expect.closeTo(-0.2, 3), expect.closeTo(0.3, 3)])
  expect(seen).toBe(1)
  // On the other side, nobody sees it.
  expect(project(place, { lat: -place.lat, lon: place.lon + 180 }).seen).toBe(0)
})

test('has the sun where it is', () => {
  const summer = sunAt(Date.UTC(2026, 5, 21, 12))
  expect(summer.lat).toBeCloseTo(23.4, 0)
  expect(Math.abs(summer.lon)).toBeLessThan(2)
  expect(sunAt(Date.UTC(2026, 11, 21, 0)).lat).toBeCloseTo(-23.4, 0)
  expect(Math.abs(sunAt(Date.UTC(2026, 11, 21, 0)).lon)).toBeGreaterThan(178)
})

test('takes the shorter way around, softly, and stops there', () => {
  const turn = turning({ lat: 0, lon: 170 })
  turn.to({ lat: 10, lon: -160 })
  const steps = Array.from({ length: 300 }, () => {
    turn.step(1 / 60, 0)
    return (turn.middle().lon + 360) % 360
  })
  expect(steps).toEqual(steps.toSorted((a, b) => a - b))
  // It neither starts nor stops with a jerk.
  expect((steps[0] ?? 0) - 170).toBeLessThan(0.1)
  expect(steps.at(-1)).toBeCloseTo(200, 1)
  expect(turn.step(1 / 60, 0)).toBe(false)
})
