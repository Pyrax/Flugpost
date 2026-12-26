import {
  isLoud,
  isTight,
  keyOf,
  keyOfWord,
  type Name,
  type Names,
  namesIn,
  type Place,
  word,
} from './names.ts'

/** Languages in which Berlins is what belongs to Berlin. */
const genitive = /^(de|nl|sv|da|no|nb|nn)$/

/** A US-Senator comes from the US, and a New York-Reise goes there. */
const piecesOf = (text: string) => {
  const last = text.slice(0, text.lastIndexOf('-'))
  return text.includes(' ') ? [last] : [...new Set([last, ...text.split('-')])]
}

const shown = ({ place, isTown, isForm }: Name, text: string): Name => ({
  isTown,
  isForm,
  place: place && !isForm && !isLoud(text) ? { ...place, name: text } : place,
})

/** What a part of a headline names, if it names anything. */
function nameOf({ all }: Names, key: string, text: string, hasGenitive: boolean): Name | undefined {
  const whole = all.get(key)
  if (whole) return shown(whole, text)
  const owner = hasGenitive && key.endsWith('s') && all.get(key.slice(0, -1))
  if (owner) return shown(owner, text.slice(0, -1))
  if (key.lastIndexOf('-') <= key.lastIndexOf(' ')) return undefined
  for (const piece of piecesOf(text)) {
    const known = all.get(keyOf(piece))
    if (known) return shown(known, piece)
  }
  return undefined
}

/** All names in a text. They have up to four words, and longer ones win: New York is not York. */
function* wordsIn(names: Names, text: string, hasGenitive: boolean): Generator<Name> {
  const words = [...text.matchAll(word)].map((found) => ({
    from: found.index,
    to: found.index + found[0].length,
    key: keyOfWord(found[0]),
    // No name begins with a small letter, and most words of a text do.
    canBegin: !/^\p{Ll}/u.test(found[0]),
  }))
  for (let at = 0; at < words.length; at++) {
    const from = words[at]
    if (!from?.canBegin) continue
    for (let count = 4; count > 0; count--) {
      const to = words[at + count - 1]
      if (!to) continue
      const key = words
        .slice(at, at + count)
        .map((it) => it.key)
        .join(' ')
      const name = nameOf(names, key, text.slice(from.from, to.to), hasGenitive)
      if (!name) continue
      yield name
      at += count - 1
      break
    }
  }
}

const isKatakana = (text = '') => /^[\p{sc=Katakana}ー]+$/u.test(text)

/** The same without spaces. A word in Katakana goes on as long as they do, so that a タイトル is not from Thailand. */
function* signsIn({ all, tight }: Names, text: string): Generator<Name> {
  for (let at = 0; at < text.length; at++) {
    const name = tight.get(text[at] ?? '')?.find((name) => {
      if (!text.startsWith(name, at)) return false
      const isPart = isKatakana(text[at - 1]) || isKatakana(text[at + name.length])
      return !(isPart && isKatakana(name))
    })
    const known = name && all.get(keyOf(name))
    if (!known) continue
    yield known
    at += name.length - 1
  }
}

/** The place that a text is about: a city that it names, or else a country or another part of the world. */
function placeIn(text: string, language: string): Place | undefined {
  const names = namesIn(language)
  let land: Place | undefined
  const found = isTight(text)
    ? signsIn(names, text)
    : wordsIn(names, text.normalize('NFC'), genitive.test(language))
  for (const { place, isTown } of found) {
    if (place && isTown) return place
    land ??= place
  }
  return land
}

/**
 * Where a story happens, as far as its title says that, or else the first words below it. `lang` is as a feed writes it,
 * and some write en_US or nothing that makes sense.
 */
export function placeOf(title: string, below: string, lang: string | undefined): Place | undefined {
  const language = /^[a-z]{2,3}(?![a-z])/i.exec(lang ?? '')?.[0].toLowerCase() ?? 'en'
  return placeIn(title, language) ?? placeIn(below.slice(0, 200), language)
}
