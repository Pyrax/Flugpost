import { Parser } from 'htmlparser2'

/** Closed on their own by the next one of the same family, so pages often leave out their end. */
const families = [
  ['li'],
  ['p'],
  ['dt', 'dd'],
  ['option', 'optgroup'],
  ['td', 'th'],
  ['tr', 'td', 'th'],
  ['tbody', 'thead', 'tfoot', 'tr', 'td', 'th'],
]
const endedBy = new Map<string, Set<string>>(
  families.flatMap((family) =>
    (family[0] === 'tr' ? ['tr'] : family[0] === 'tbody' ? family.slice(0, 3) : family).map(
      (name) => [name, new Set(family)] as const,
    ),
  ),
)
const voids = new Set(
  'area base br col embed hr img input link meta param source track wbr path circle rect'.split(
    ' ',
  ),
)

/**
 * Whether HTML is nested like something a person made. Parsers and everything that walks the result take far longer for
 * each step down, so a page or feed made for it could keep a server busy. This looks at every tag only once.
 */
export const isSensible = (html: string, deepest = 120, most = 60_000): boolean =>
  looksSensible(html, deepest, most) || isParsedSensibly(html, deepest, most)

/** Counts what the parser finds. It takes longer, but knows that the "i<e.length" of a script is no tag. */
function isParsedSensibly(html: string, deepest: number, most: number): boolean {
  let depth = 0
  let count = 0
  const isTooMuch = () => depth > deepest || count > most
  const step = (down: 1 | -1) => () => {
    depth += down
    count++
    if (isTooMuch()) parser.pause()
  }
  const parser = new Parser({ onopentagname: step(1), onclosetag: step(-1) })
  parser.write(html)
  return !isTooMuch()
}

function looksSensible(html: string, deepest: number, most: number): boolean {
  const open: string[] = []
  const counts = new Map<string, number>()
  const close = () => {
    const name = open.pop() as string
    counts.set(name, (counts.get(name) ?? 1) - 1)
  }
  let count = 0
  for (const [, slash, name = ''] of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)/gi)) {
    if (++count > most) return false
    const tag = name.toLowerCase()
    if (voids.has(tag)) continue
    if (slash) {
      // An end without a beginning closes nothing.
      if (!counts.get(tag)) continue
      while (open.at(-1) !== tag) close()
      close()
      continue
    }
    const ended = endedBy.get(tag)
    while (ended?.has(open.at(-1) ?? '')) close()
    open.push(tag)
    counts.set(tag, (counts.get(tag) ?? 0) + 1)
    if (open.length > deepest) return false
  }
  return true
}
