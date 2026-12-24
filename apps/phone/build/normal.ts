/** What the replacement for String.normalize has to know, see src/web/normal.ts. */
export interface NormalTables {
  /** One per line: a character and the parts it is made of, such as "é" and "e" with an accent. */
  parts: string
  /** Also characters that only look alike, such as "①" and "1". */
  alike: string
  /** One per line: two characters and the one they become together. */
  pairs: string
  /** Marks that belong below, above and so on, one line for each place, in the order they are written. */
  marks: string
}

/** Node knows all of this, so nothing has to be downloaded or kept up to date. */
export function normalTables(): NormalTables {
  const parts: string[] = []
  const alike: string[] = []
  const pairs: string[] = []
  const places: string[][] = []
  const swaps = (a: string, b: string) => (a + b).normalize('NFD') === b + a
  for (let code = 0x80; code <= 0x10ffff; code++) {
    // Korean syllables follow a rule, and halves of characters have no parts.
    if (code >= 0xac00 && code <= 0xdfff) continue
    const char = String.fromCodePoint(code)
    const split = char.normalize('NFD')
    const simple = char.normalize('NFKD')
    if (split !== char) {
      parts.push(char + split)
      const last = [...split].at(-1) ?? ''
      const first = split.slice(0, -last.length).normalize('NFC')
      if (char.normalize('NFC') === char) pairs.push(first + last + char)
    } else if (swaps(char, '\u0334') || swaps('\u0345', char)) {
      const place = places.find(([other = '']) => !swaps(char, other) && !swaps(other, char))
      if (place) place.push(char)
      else {
        const after = places.findIndex(([other = '']) => swaps(other, char))
        places.splice(after < 0 ? places.length : after, 0, [char])
      }
    }
    if (simple !== split) alike.push(char + simple)
  }
  return {
    parts: parts.join('\n'),
    alike: alike.join('\n'),
    pairs: pairs.join('\n'),
    marks: places.map((place) => place.join('')).join('\n'),
  }
}
