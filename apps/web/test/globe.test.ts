import { expect, test } from 'vitest'
import { homeOf } from '../src/themes/globe/names.ts'
import { placeOf } from '../src/themes/globe/places.ts'
import { project, sunAt, turnedTo } from '../src/themes/globe/sphere.ts'
import { turning } from '../src/themes/globe/turning.ts'

const found: [title: string, lang: string, name: string | undefined][] = [
  ['Night trains return to Vienna', 'en', 'Vienna'],
  ['New York counts its rats', 'en', 'New York'],
  ['NEW YORK MAYOR SWORN IN', 'en', 'New York'],
  ['IRAN: talks begin again', 'en', 'Iran'],
  ['What the White House wants', 'en', 'Washington'],
  ['German railways are late', 'en', 'Germany'],
  ['North Korean hackers steal crypto', 'en', 'North Korea'],
  ['New Jersey elects a governor', 'en', 'New Jersey'],
  ['British Columbia burns', 'en', 'British Columbia'],
  ['Côte d’Ivoire wins the cup', 'en', 'Côte d’Ivoire'],
  ['Berlins Brücken bröckeln', 'de', 'Berlin'],
  ['Kölner Dom wird teurer', 'de', 'Köln'],
  ['Regen in Köln', 'de', 'Köln'],
  ['Teheran droht mit Vergeltung', 'de', 'Teheran'],
  ['Papst Leo in Rom gewählt', 'de', 'Rom'],
  ['In den Niederlanden stürzt die Regierung', 'de', 'Niederlanden'],
  ['Sachsen-Anhalt wählt', 'de', 'Sachsen-Anhalt'],
  ['US-Senator tritt zurück', 'de', 'US'],
  ['Auf Island bricht ein Vulkan aus', 'de', 'Island'],
  ['Le Royaume-Uni vote', 'fr', 'Royaume-Uni'],
  ['Trafic coupé à Nice', 'fr', 'Nice'],
  ['Granada estrena tren', 'es', 'Granada'],
  ['México responde a EEUU', 'es', 'México'],
  ['Stati Uniti, stop al governo', 'it', 'Stati Uniti'],
  ['Porto Rico sem luz', 'pt', 'Porto Rico'],
  ['東京都知事が会見', 'ja', '東京'],
  ['タイで洪水', 'ja', 'タイ'],
  // The language as some feeds write it, or not at all.
  ['Talks in Kenya', 'en_us', 'Kenya'],
  ['Talks in Kenya', 'x', 'Kenya'],
  // These are somebody or something else.
  ['Join us in the garden', 'en', undefined],
  ['Turkeys are cheaper this year', 'en', undefined],
  ['Michael Jordan plays again', 'en', undefined],
  ['Paris Hilton cooks', 'en', undefined],
  ['A new Rom-Com for the winter', 'en', undefined],
  ['Love Island: Das sind die Neuen', 'de', undefined],
  ['Maurice Ravel au piano', 'fr', undefined],
  ['新しいタイトル', 'ja', undefined],
  ['Apple shows a phone', 'en', undefined],
]
test.each(found)('finds the place in “%s”', (title, lang, name) => {
  expect(placeOf(title, '', lang)?.name).toBe(name)
})

test('knows the usual names of places in the languages that it reads most', () => {
  const missed = Object.entries({
    en: 'Dubai, UAE, Vatican, Ivory Coast, Czech Republic, Puerto Rico, Belgian, Afghan, Ohio, Quebec, Gaza, Scotland',
    de: 'Dubai, Kongo, Bosnien, Vatikan, St. Petersburg, Türkei, USA, Bayern, Hessen, Hannover, Nahost, Großbritannien, Schweiz, Ostsee, Cherson, Bachmut',
    fr: 'États-Unis, Allemagne, Lille, Moyen-Orient, Pékin, Londres, Corse, Tchéquie, Algérie, Cisjordanie',
    es: 'EE.UU., Alemania, Londres, Cataluña, Pekín, Oriente Medio, Valencia, Málaga, Venezuela',
    it: 'Germania, Svizzera, Roma, Firenze, Medio Oriente, Sicilia, Regno Unito',
    nl: 'Duitsland, Brussel, Den Haag, Utrecht, Frankrijk',
    pt: 'Alemanha, Japão, Madri, Nova York, Amsterdã, França',
    ja: '米国, ガザ, キーウ, 中国, 大阪, ロシア, 中東',
  }).flatMap(([lang, names]) => names.split(', ').filter((name) => !placeOf(name, '', lang)))
  expect(missed).toEqual([])
})

test('looks below the title only when that names no place', () => {
  expect(placeOf('A bridge falls', 'It happened in Genoa.', 'en')?.name).toBe('Genoa')
  expect(placeOf('A bridge falls in Lisbon', 'As in Genoa.', 'en')?.name).toBe('Lisbon')
})

test('knows the city of a time zone, and does without one', () => {
  expect(homeOf('Europe/Berlin')).toMatchObject({ name: 'Berlin' })
  expect(homeOf('America/New_York')).toMatchObject({ name: 'New York' })
  expect(homeOf('Asia/Dubai')).toMatchObject({ lat: 25.2 })
  expect(homeOf('Europe/Sofia')).toMatchObject({ lat: 42.7 })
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
