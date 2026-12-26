import {
  callings,
  cities,
  countries,
  forms,
  others,
  peoples,
  regions,
  unclear,
  zones,
} from './gazetteer.ts'
import type { Spot } from './sphere.ts'

/** A place on the earth, with its name in the language of the headline. */
export interface Place extends Spot {
  name: string
}

/** A name that a headline can have. Paris Hilton is one as well, but she is no place. */
export interface Name {
  place: Place | undefined
  isTown: boolean
  /** The headline has another form of it: French farmers are from France. */
  isForm: boolean
}

export interface Names {
  /** By what `keyOf` makes of them. */
  all: Map<string, Name>
  /** Those in Japanese or Chinese, by their first character, and the longest ones first. */
  tight: Map<string, string[]>
}

/** What stands behind an apostrophe is a word of its own, in Europe’s as in Côte d’Ivoire. */
export const word = /[\p{L}\p{N}.-]*[\p{L}\p{N}]/gu

/** Accents differ from one language to the next. Capitals stay, because they tell Turkey from turkey. */
const plain = (text: string) =>
  /^[ -~]*$/.test(text)
    ? text
    : text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .normalize('NFC')

/** Some outlets write in capitals. Short words stay as they are, because US is a country and us is not. */
export const isLoud = (text: string) => text.length > 3 && text === text.toUpperCase()

export const keyOfWord = (text: string) =>
  plain(isLoud(text) ? text[0] + text.slice(1).toLowerCase() : text)
export const keyOf = (text: string) => (text.match(word) ?? []).map(keyOfWord).join(' ')

/** Japanese and Chinese have no spaces between their words. */
export const isTight = (text: string) => /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u.test(text)

/** Each line has all names of a place and then where it is. */
const spotsIn = (list: string) =>
  list
    .trim()
    .split('\n')
    .map((line) => {
      const [names = '', lat, lon] = line.split(':')
      return { names: names.split('|'), spot: { lat: Number(lat), lon: Number(lon) } }
    })

/** Names, and then the code of a country. */
const codesIn = (list: string) =>
  [...list.matchAll(/([^:]+):([A-Z]{2})\s*/g)].map(([, names = '', code = '']) => ({
    names: names.trim().split('|'),
    code,
  }))

const spots = new Map(
  countries
    .trim()
    .split(/\s+/)
    .map((entry): [string, Spot] => {
      const [code = '', lat, lon] = entry.split(':')
      return [code, { lat: Number(lat), lon: Number(lon) }]
    }),
)

/** The browser knows the names of all countries in every language. Some have another one in brackets. */
function countryNames(language: string) {
  const [long, short] = (['long', 'short'] as const).map((style) => {
    const names = new Intl.DisplayNames([language, 'en'], { type: 'region', style })
    return (code: string) => (names.of(code) ?? code).replace(/ \(.*/, '')
  })
  return { long: long ?? String, short: short ?? String }
}

function build(language: string): Names {
  const isEnglish = language === 'en'
  const all: Names['all'] = new Map()
  const tight: Names['tight'] = new Map()

  /** Whatever has a name first keeps it. */
  const add = (name: string, { place, isTown = false, isForm = isEnglish }: Partial<Name>) => {
    const key = keyOf(name)
    if (!all.has(key)) all.set(key, { place, isTown, isForm })
    // In a title in capitals, the short words of a long name stay as they are: NEW York.
    const loud = / \S{1,3}\b|^\S{1,3} /.test(key) ? keyOf(name.toUpperCase()) : key
    if (!all.has(loud)) all.set(loud, { place, isTown, isForm })
    if (!isTight(name)) return
    const first = name[0] ?? ''
    tight.set(
      first,
      [...(tight.get(first) ?? []), name].sort((a, b) => b.length - a.length),
    )
  }
  /** English headlines get one name for a place, and all others the one that they have themselves. */
  const addAll = (names: string[], spot: Spot | undefined, isTown = false, english = names[0]) => {
    if (!spot) return
    for (const name of names)
      add(name, { place: { name: (isEnglish && english) || name, ...spot }, isTown })
  }

  for (const name of others.split('|')) add(name.trim(), {})
  for (const { names, spot } of spotsIn(cities)) addAll(names, spot, true)
  const called = new Map<string, string | undefined>()
  for (const { names, code } of codesIn(callings)) {
    addAll(names, spots.get(code))
    called.set(code, names[0])
  }
  for (const { names, spot } of spotsIn(regions)) addAll(names, spot)
  const { long, short } = countryNames(language)
  for (const [code, spot] of spots)
    if (!unclear.includes(`${language}:${code}`))
      for (const name of [long(code), short(code)]) addAll([name], spot)
  if (isEnglish)
    for (const { names, code } of codesIn(peoples))
      addAll(names, spots.get(code), false, called.get(code) ?? long(code))
  for (const line of forms.trim().split('\n')) {
    const [only, form = '', name = '', shown = name] = line.split('|')
    const known = only === language ? all.get(keyOf(name)) : undefined
    if (known?.place) add(form, { ...known, place: { ...known.place, name: shown }, isForm: true })
  }
  return { all, tight }
}

const built = new Map<string, Names>()
/** Every name in a language. It takes some milliseconds, so it is done once. */
export function namesIn(language: string): Names {
  const names = built.get(language) ?? build(language)
  built.set(language, names)
  return names
}

let homes: Map<string, Place> | undefined
/** The city that the time zone of this device is named after. Nobody is asked where they are. */
export function homeOf(zone = Intl.DateTimeFormat().resolvedOptions().timeZone): Place | undefined {
  homes ??= new Map(
    spotsIn(cities + zones).flatMap(({ names, spot }) =>
      names.map((name) => [keyOf(name), { name: names[0] ?? name, ...spot }]),
    ),
  )
  return homes.get(keyOf(zone.split('/').at(-1)?.replaceAll('_', ' ') ?? ''))
}
