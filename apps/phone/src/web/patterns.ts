/**
 * Teaches regular expressions the character classes of Unicode, such as \p{L}. See build/unicode.ts for the lists.
 * It also writes \- between brackets in another way, because Lynx refuses it together with the flag "u".
 */

type Lists = Record<string, string>

const hex = (code: number) => `\\u{${code.toString(16)}}`

/** The characters of a class as ranges, the way they stand between square brackets. */
export function rangesOf(list: string): string {
  let at = 0
  return list
    .split(',')
    .map((entry) => {
      const [gap = '0', length = '0'] = entry.split('.')
      const start = at + Number.parseInt(gap, 36)
      at = start + Number.parseInt(length, 36)
      return at === start ? hex(start) : `${hex(start)}-${hex(at)}`
    })
    .join('')
}

export function spellOut(source: string, lists: Lists): string {
  let isInside = false
  return source.replace(/\\([pP])\{(\w+)\}|\\.|[[\]]/g, (match, kind?: string, name = '') => {
    if (match === '[') isInside = true
    if (match === ']') isInside = false
    if (match === '\\-' && isInside) return '\\x2d'
    if (!kind) return match
    const list = lists[name]
    if (list === undefined) throw new SyntaxError(`Unknown class of characters: ${name}`)
    const ranges = rangesOf(list)
    if (!isInside) return `[${kind === 'P' ? '^' : ''}${ranges}]`
    if (kind === 'P') throw new SyntaxError('A class cannot be turned around inside brackets.')
    return ranges
  })
}

const isHard = (source: string, flags = '') =>
  /\\p\{/i.test(source) || (flags.includes('u') && source.includes('\\-'))

/** Replaces RegExp with one that puts the characters in first. The patterns it makes are ordinary ones. */
export function teach(Native: RegExpConstructor, lists: Lists): RegExpConstructor {
  const made = new Map<string, string>()
  // An arrow function could not be used with "new".
  function make(source: string | RegExp = '', flags?: string): RegExp {
    if (typeof source !== 'string' || !isHard(source, flags)) return new Native(source, flags)
    let full = made.get(source)
    if (full === undefined) {
      full = spellOut(source, lists)
      made.set(source, full)
    }
    const pattern = new Native(full, flags)
    // Libraries build new patterns out of the source of old ones, and those should stay short.
    Object.defineProperty(pattern, 'source', { value: source })
    return pattern
  }
  make.prototype = Native.prototype
  return Object.setPrototypeOf(make, Native)
}
