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

/** Nothing when a text is too short to tell, or most likely in another language than these. */
function guess(text: string): string | undefined {
  const words =
    text
      .slice(0, 3000)
      .toLowerCase()
      .match(/\p{L}+/gu) ?? []
  const [first, second] = lists
    .map(([code, list]) => ({ code, hits: words.filter((word) => list.has(word)).length }))
    .sort((a, b) => b.hits - a.hits)
  if (!first || !second || first.hits < 3) return undefined
  const isClear = first.hits >= words.length * 0.15 && first.hits >= second.hits * 1.25
  return isClear ? first.code : undefined
}
