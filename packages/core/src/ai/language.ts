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
  const [first, second] = lists
    .map(([code, list]) => ({ code, hits: hits(words, list) }))
    .sort((a, b) => b.hits - a.hits)
  if (!first || !second || first.hits < 3) return undefined
  const isClear = first.hits >= words.length * 0.15 && first.hits >= second.hits * 1.25
  return isClear ? first.code : undefined
}

/** What a language is called: its code, its name in English and the one it has for itself. */
function namesOf(code: string): string[] {
  const base = code.slice(0, 2).toLowerCase()
  try {
    return [
      base,
      ...['en', base].map(
        (locale) =>
          new Intl.DisplayNames([locale], { type: 'language' }).of(base)?.toLowerCase() ?? base,
      ),
    ]
  } catch {
    return [base]
  }
}

/** True when an article with this language code is already in the wanted language. */
export const speaks = (code: string | null, language: string): boolean =>
  Boolean(code && language) && namesOf(code ?? '').includes(language.toLowerCase())

/** The same for a language in the words of a person, such as "Brazilian Portuguese" or "English (US)". */
function isPartOf(code: string, language: string): boolean {
  const words = new Set(language.toLowerCase().match(/\p{L}+/gu))
  return namesOf(code)
    .flatMap((name) => name.split(/[^\p{L}]+/u))
    .some((word) => words.has(word))
}

/** Fewer words than this say nothing. */
const fewWords = 20

/**
 * True when a text is surely in another language than the wanted one. In doubt it is not, because nobody wants to have
 * an article translated into its own language.
 */
export function isForeign(text: string, declared: string | null, language: string): boolean {
  const seen = guess(text)
  const code = languageOf(text, declared)
  if ([seen, code].some((one) => one && isPartOf(one, language))) return false
  const wanted = lists.find(([code]) => isPartOf(code, language))
  if (seen || !wanted) return Boolean(code)
  // Neither says it for sure. Then the text has at least to lack the words that the wanted language is full of.
  const words = wordsOf(text)
  if (!code && words.length < fewWords) return false
  return hits(words, wanted[1]) < words.length * 0.1
}
