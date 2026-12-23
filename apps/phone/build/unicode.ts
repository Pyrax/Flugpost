/** The character classes that regular expressions of the engine and its libraries name, such as \p{L} for letters. */
const classes = [
  'L',
  'N',
  'M',
  'P',
  'S',
  'Z',
  'Cc',
  'Cf',
  'Cs',
  'Pi',
  'Ps',
  'White_Space',
  'Extended_Pictographic',
  'Emoji_Component',
  'Regional_Indicator',
]

/** Lists the characters of each class as distances and lengths, because the JavaScript engine of Lynx does not know them. */
export const unicode = (): Record<string, string> =>
  Object.fromEntries(
    classes.map((name) => {
      const inside = new RegExp(`^\\p{${name}}$`, 'u')
      const out: string[] = []
      let end = 0
      for (let code = 0; code <= 0x10ffff; code++) {
        if (!inside.test(String.fromCodePoint(code))) continue
        const start = code
        while (code < 0x10ffff && inside.test(String.fromCodePoint(code + 1))) code++
        out.push(`${(start - end).toString(36)}.${(code - start).toString(36)}`)
        end = code
      }
      return [name, out.join().replace(/\.0(?=,|$)/g, '')]
    }),
  )
