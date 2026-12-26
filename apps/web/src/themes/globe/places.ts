import { cities, countries, regions } from './gazetteer.ts'
import type { Spot } from './sphere.ts'

/** A place on the earth, with its name in the language of the headline. */
export interface Place extends Spot {
  name: string
}

/** Accents differ from one language to the next, and capitals tell Turkey from turkey. */
const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')

/** Countries whose name is mostly somebody or something else in English. */
const unclear = new Set(['Chad', 'Georgia', 'Guinea', 'Jordan'])

/** Some outlets write in capitals. Short words stay as they are, because US is a country and us is not. */
const inSmall = (word: string) =>
  word.length > 3 && word === word.toUpperCase() ? word[0] + word.slice(1).toLowerCase() : word

/** The words of a text. What stands behind an apostrophe is one of its own, in Europe’s as in Côte d’Ivoire. */
const wordsOf = (text: string) =>
  plain(text)
    .match(/[\p{L}\p{N}.-]*[\p{L}\p{N}]/gu)
    ?.map(inSmall) ?? []
const keyOf = (name: string) => wordsOf(name).join(' ')

/** Each line has all names of a place, the first one for the screen, and then where it is. */
const read = (list: string): [names: string[], place: Place][] =>
  list
    .trim()
    .split('\n')
    .map((line) => {
      const [all = '', lat, lon] = line.split(':')
      const names = all.split('|')
      return [names, { name: names[0] ?? '', lat: Number(lat), lon: Number(lon) }]
    })

/** Every name of a place, with the English one and as it is written in its own language. */
type Names = Map<string, { place: Place; as: string }>
let towns: Names | undefined
const lands = new Map<string, Names>()

const mapOf = (list: string): Names =>
  new Map(read(list).flatMap(([names, place]) => names.map((as) => [keyOf(as), { place, as }])))

/** The browser knows the names of all countries in every language. */
function landsIn(language: string): Names {
  const known = lands.get(language)
  if (known) return known
  const found: Names = new Map()
  for (const style of ['long', 'short'] as const) {
    const names = new Intl.DisplayNames([language, 'en'], { type: 'region', style })
    for (const entry of countries.trim().split(/\s+/)) {
      const [code = '', lat, lon] = entry.split(':')
      const name = names.of(code) ?? code
      if (language !== 'en' || !unclear.has(name))
        found.set(keyOf(name), { place: { name, lat: Number(lat), lon: Number(lon) }, as: name })
    }
  }
  for (const [name, place] of mapOf(regions)) found.set(name, place)
  lands.set(language, found)
  return found
}

/** Japanese has no spaces between its words. */
const isWithoutSpaces = (text: string) => /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(text)

/** Berlins is what belongs to Berlin, and a US-Senator comes from the US. */
const partOf = (names: Names, key: string) =>
  [key.replace(/s$/, ''), ...key.split('-')].map((part) => names.get(part)).find(Boolean)

/** The first of these names in a text. A name has up to four words, and longer ones win: New York is not York. */
function firstOf(names: Names, text: string) {
  if (isWithoutSpaces(text)) {
    const known = [...names].find(([, { as }]) => isWithoutSpaces(as) && text.includes(as))
    return known?.[1]
  }
  const words = wordsOf(text)
  for (let at = 0; at < words.length; at++)
    for (let count = 4; count > 0; count--) {
      const key = words.slice(at, at + count).join(' ')
      const found = names.get(key) ?? partOf(names, key)
      if (found) return found
    }
  return undefined
}

/** The place that a text is about: a city that it names, or else a country or another part of the world. */
function placeIn(text: string, language: string): Place | undefined {
  towns ??= mapOf(cities)
  const found = firstOf(towns, text) ?? firstOf(landsIn(language), text)
  // An English headline may also name the people of a country, or a house such as the Pentagon.
  return found && language !== 'en' ? { ...found.place, name: found.as } : found?.place
}

/** Where a story happens, as far as its title says that, or else the first words below it. */
export function placeOf(title: string, below: string, lang: string | undefined): Place | undefined {
  const language = lang?.split('-')[0] || 'en'
  return placeIn(title, language) ?? placeIn(below.slice(0, 200), language)
}

/** The city that the time zone of this device is named after. Nobody is asked where they are. */
export function homeOf(zone = Intl.DateTimeFormat().resolvedOptions().timeZone): Place | undefined {
  towns ??= mapOf(cities)
  return towns.get(zone.split('/').at(-1)?.replaceAll('_', ' ') ?? '')?.place
}
