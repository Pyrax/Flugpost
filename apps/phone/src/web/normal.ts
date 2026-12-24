import type { NormalTables } from '../../build/normal.ts'

/** Korean syllables are put together by a rule: 19 beginnings, 21 vowels and 27 endings or none. */
const syllable = 0xac00
const [lead, vowel, tail] = [0x1100, 0x1161, 0x11a7]

const lines = (text: string) => text.split('\n')
const toMap = (text: string, size: number) =>
  new Map(
    lines(text).map((line) => {
      const chars = [...line]
      return [chars.slice(0, size).join(''), chars.slice(size).join('')]
    }),
  )

/** String.normalize, which the JavaScript engine of Lynx does not have. The tables are written in by the build. */
export function normalizer(tables: NormalTables) {
  let maps: Record<'parts' | 'alike' | 'pairs', Map<string, string>> | undefined
  let places: Map<string, number> | undefined
  const read = () => {
    maps ??= {
      parts: toMap(tables.parts, 1),
      alike: toMap(tables.alike, 1),
      pairs: toMap(tables.pairs, 2),
    }
    places ??= new Map(
      lines(tables.marks).flatMap((line, index) => [...line].map((char) => [char, index + 1])),
    )
    return { maps, places }
  }

  function split(text: string, isAlike: boolean): string[] {
    const { maps, places } = read()
    const out: string[] = []
    for (const char of text) {
      const index = (char.codePointAt(0) ?? 0) - syllable
      if (index >= 0 && index < 11172) {
        out.push(String.fromCharCode(lead + Math.floor(index / 588)))
        out.push(String.fromCharCode(vowel + Math.floor((index % 588) / 28)))
        if (index % 28) out.push(String.fromCharCode(tail + (index % 28)))
      } else out.push(...((isAlike && maps.alike.get(char)) || maps.parts.get(char) || char))
    }
    // Marks on the same letter stand in a fixed order, no matter how they were typed.
    for (let at = 1; at < out.length; at++) {
      const char = out[at] as string
      const place = places.get(char)
      if (!place) continue
      let to = at
      while (to > 0 && (places.get(out[to - 1] as string) ?? 0) > place) {
        out[to] = out[to - 1] as string
        to--
      }
      out[to] = char
    }
    return out
  }

  function pair(first: string, second: string): string | undefined {
    const [a, b] = [first.charCodeAt(0), second.charCodeAt(0)]
    if (a >= lead && a < lead + 19 && b >= vowel && b < vowel + 21)
      return String.fromCharCode(syllable + ((a - lead) * 21 + b - vowel) * 28)
    if (a >= syllable && a < syllable + 11172 && (a - syllable) % 28 === 0)
      if (b > tail && b < tail + 28) return String.fromCharCode(a + b - tail)
    return read().maps.pairs.get(first + second)
  }

  function join(chars: string[]): string {
    const { places } = read()
    const out: string[] = []
    let start = -1
    let before = 0
    for (const char of chars) {
      const place = places.get(char) ?? 0
      // Something of the same place in between keeps a mark away from its letter.
      const isFree = out.length - 1 === start || (before > 0 && before < place)
      const both = start >= 0 && isFree ? pair(out[start] as string, char) : undefined
      if (both) {
        out[start] = both
        continue
      }
      out.push(char)
      if (place === 0) start = out.length - 1
      before = place
    }
    return out.join('')
  }

  return function normalize(this: string, form = 'NFC'): string {
    const text = String(this)
    if (!/^NFK?[CD]$/.test(form)) throw new RangeError(`Unknown form: ${form}`)
    if (/^[\0-\x7f]*$/.test(text)) return text
    const chars = split(text, form.includes('K'))
    return form.endsWith('C') ? join(chars) : chars.join('')
  }
}
