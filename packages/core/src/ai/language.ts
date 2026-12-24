import { baseOf, codeOf, codeOfName } from './names.ts'

/** Short words that are everywhere in a language. Those that several share are in each of them, so they decide nothing. */
const common = {
  en: 'the and of is with that was for are has to in on at from by it a',
  de: 'der die und das nicht ist mit für ein auf im zum von wird den dem des eine sind nach bei aus in am zu sich vom hat',
  fr: 'le les des est dans pour une qui du pas de la en et un à au sur par plus l d a',
  es: 'el los las que por una más este con del es como de la en y un se su para al a',
  it: 'il che di per una della sono non gli più la le un in e del da i a al',
  pt: 'os que não uma com para do da em mais de o a um no na se e ao dos',
  nl: 'het een van de niet dat zijn voor op ook in en is met te aan er bij',
  pl: 'nie się na jest że do to jak przez oraz w i z o po za dla',
  da: 'og det der er til af den at en de som på har ikke med i for fra vil',
  sv: 'och det att som är på för den en de med har av till inte i ett från vill',
  no: 'og det som er til av den at en de på har ikke med i for fra vil å etter',
  cs: 'na se je že do to jako si a v z o po za pro by jsou',
  ca: 'de la el que els i a les en un per una amb del és no al ha més l d s han va dels',
  hu: 'a az és hogy nem egy is van volt meg csak már még de ha mint el ki ez azt',
  ro: 'de la în și un o pe din că este nu cu să mai a ar vor iar',
}

const lists = Object.entries(common).map(
  ([code, words]) => [code, new Set(words.split(' '))] as const,
)

/** The code of the language of a text. Feeds declare the wrong one now and then, but a language that is not in the list has to be believed. */
export function languageOf(text: string, declared: string | null = null): string | null {
  const isKnown = !declared || declared.slice(0, 2).toLowerCase() in common
  return (isKnown && guess(text)) || declared
}

const wordsOf = (text: string) =>
  text
    .slice(0, 3000)
    .toLowerCase()
    .match(/\p{L}+/gu) ?? []

const hits = (words: string[], list: Set<string>) => words.filter((word) => list.has(word)).length

/** Nothing when a text is too short to tell, or most likely in another language than these. */
function guess(text: string): string | undefined {
  const words = wordsOf(text)
  const [first, ...others] = lists
    .map(([code, list]) => ({ code, hits: hits(words, list) }))
    .sort((a, b) => b.hits - a.hits)
  // Danish and Norwegian are hardly ever far apart, and still far from all others.
  const second = others.find(({ code }) => !alike[first?.code ?? '']?.includes(code))
  if (!first || !second || first.hits < 3) return undefined
  const isClear = first.hits >= words.length * 0.15 && first.hits >= second.hits * 1.25
  return isClear ? first.code : undefined
}

/** True when an article with this language code is already in the wanted language. */
export const speaks = (code: string | null, language: string): boolean =>
  Boolean(code && language) && baseOf(code ?? '') === codeOfName(language)

/** Languages that look like one with a list above. Most of them have none of their own. */
const alike: Record<string, string[]> = {
  cs: ['sk', 'sl', 'hr', 'sr', 'bs'],
  pl: ['sk', 'sl', 'hr', 'sr', 'bs'],
  es: ['ca', 'gl'],
  fr: ['ca', 'lb'],
  it: ['ca'],
  pt: ['ca', 'gl'],
  nl: ['af', 'fy'],
  de: ['af', 'lb'],
  da: ['no', 'is'],
  no: ['da', 'is'],
}

const cyrillic = /\p{Script=Cyrillic}/gu
const arabic = /\p{Script=Arabic}/gu
const letters: Record<string, RegExp> = {
  ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  zh: /\p{Script=Han}/gu,
  ko: /\p{Script=Hangul}/gu,
  ...Object.fromEntries(['ru', 'uk', 'be', 'bg', 'mk'].map((code) => [code, cyrillic])),
  ...Object.fromEntries(['ar', 'fa', 'ur'].map((code) => [code, arabic])),
  sr: /[\p{Script=Cyrillic}\p{Script=Latin}]/gu,
  el: /\p{Script=Greek}/gu,
  he: /\p{Script=Hebrew}/gu,
  th: /\p{Script=Thai}/gu,
  ka: /\p{Script=Georgian}/gu,
  hy: /\p{Script=Armenian}/gu,
  hi: /\p{Script=Devanagari}/gu,
  mr: /\p{Script=Devanagari}/gu,
  ne: /\p{Script=Devanagari}/gu,
}
/** These have letters of their own, too. */
const hasOwnLetters = /^(bn|pa|gu|ta|te|kn|ml|si|lo|km|my|am|kk|uz|az)$/

/** Whether a text is mostly in letters that a language does not use. */
function isInOtherLetters(text: string, code: string): boolean {
  if (hasOwnLetters.test(code)) return false
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0
  const all = count(/\p{L}/gu)
  return all >= 40 && count(letters[code] ?? /\p{Script=Latin}/gu) < all * 0.3
}

/** How many more words of one language than of another a text has. */
function lead(text: string, one: string, other: string): number {
  const words = wordsOf(text)
  const [a = 0, b = 0] = [one, other].map((code) =>
    hits(words, new Map(lists).get(code) ?? new Set()),
  )
  return a - b
}

/** Whether a text has the words that a language is full of. Nothing for a language without a list. */
function sounds(text: string, code: string): boolean | undefined {
  const words = wordsOf(text)
  const own = lists.find(([listed]) => listed === code)?.[1]
  // "a" is a word in half of all languages.
  return (
    own &&
    hits(
      words.filter((word) => word.length > 1),
      own,
    ) >=
      words.length * 0.1
  )
}

/**
 * True when a text is surely in another language than the wanted one. In doubt it is not, because nobody wants to have
 * an article translated into its own language. Feeds may declare a wrong language, so the text itself counts more.
 */
export function isForeign(written: string, declared: string | null, language: string): boolean {
  const wanted = codeOf(language)
  if (!wanted) return false
  const text = written.replace(/\b(https?:\/\/|www\.)\S+/gi, ' ')
  // Some feeds say "und" or "mul".
  const said = codeOfName(baseOf(declared ?? ''))
  const seen = guess(text)
  if (seen === wanted) return false
  if (seen && said !== wanted) return said === seen || !alike[seen]?.includes(wanted)
  // A few words do not prove that a feed is wrong.
  if (seen && wanted in common)
    return !alike[seen]?.includes(wanted) && lead(text, seen, wanted) >= 4
  // Its own letters do. Others may be those of the code or the names in an article.
  if (said === wanted) return !(wanted in letters) && isInOtherLetters(text, wanted)
  if (isInOtherLetters(text, wanted)) return true
  if (!said || sounds(text, wanted)) return false
  // Many feeds say that they are in English because nobody has changed it. Then the text has to fit to that.
  return (sounds(text, wanted) === false && said !== 'en') || sounds(text, said) !== false
}
