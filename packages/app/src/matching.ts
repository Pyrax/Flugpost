import { splitWords } from '@flugpost/core'

export interface Paragraph {
  text: string
  isHeading: boolean
}

/** Paragraphs that belong together, by their numbers. One side is empty where the other text has nothing like it. */
export interface Match {
  before: number[]
  after: number[]
}

/** The words of a paragraph in a shape that survives another ending, another spelling and often another language. */
const stemsOf = ({ text }: Paragraph) =>
  new Set(
    splitWords(
      text
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        // 1.140 and 1,140 are the same number, and so are 0,75 and 0.75.
        .replace(/(\d)[.,'’\s](?=\d{3}(?!\d))/g, '$1')
        .replace(/(\d),(?=\d)/g, '$1.')
        .replace(/[-−+#]/g, ' '),
    ).flatMap((word) => {
      if (!/[\p{L}\p{N}]/u.test(word)) return []
      return [/^\d/.test(word) ? word : word.slice(0, 5)]
    }),
  )

/** In which paragraphs each word is. */
function placesOf(texts: Set<string>[]): Map<string, number[]> {
  const places = new Map<string, number[]>()
  for (const [at, stems] of texts.entries())
    for (const stem of stems) {
      const known = places.get(stem)
      if (known) known.push(at)
      else places.set(stem, [at])
    }
  return places
}

interface Side {
  /** What all words of each paragraph weigh. */
  weights: number[]
  /** The part of them that is anywhere in the other text. */
  known: number[]
}

/** What the paragraphs of two texts have in common. A rare word weighs more than one that is everywhere. */
function weigh(before: Paragraph[], after: Paragraph[]) {
  const [a, b] = [before.map(stemsOf), after.map(stemsOf)]
  const [inA, inB] = [placesOf(a), placesOf(b)]
  const part = (stem: string) =>
    Math.max((inA.get(stem)?.length ?? 0) / a.length, (inB.get(stem)?.length ?? 0) / b.length)
  const weigh = (stems: Iterable<string>) => {
    let sum = 0
    for (const stem of stems) sum += Math.log(1 + 1 / part(stem))
    return sum
  }
  const sideOf = (texts: Set<string>[], others: Map<string, unknown>): Side => ({
    weights: texts.map(weigh),
    known: texts.map((stems) => weigh([...stems].filter((stem) => others.has(stem)))),
  })
  const shared = new Float64Array(a.length * b.length)
  for (const [stem, rows] of inA) {
    const weight = weigh([stem])
    for (const j of inB.get(stem) ?? [])
      for (const i of rows) shared[i * b.length + j] = weight + (shared[i * b.length + j] ?? 0)
  }
  return {
    a: sideOf(a, inB),
    b: sideOf(b, inA),
    shared: (i: number, j: number) => shared[i * b.length + j] ?? 0,
  }
}

type Weights = ReturnType<typeof weigh>

const sum = (numbers: number[]) => numbers.reduce((all, one) => all + one, 0)

/**
 * In the same language, two paragraphs that say the same share most of their words. Each paragraph of both texts finds
 * its partner on its own, so the newer text may have another order.
 */
function matchByWords(
  { a, b, shared }: Weights,
  before: Paragraph[],
  after: Paragraph[],
  isInOrder: boolean,
): Match[] {
  /** The part of a paragraph that is in the other one. Of two that fit about as well, the one at the same place wins. */
  const fit = (i: number, j: number, weight = 0) => {
    if (before[i]?.isHeading !== after[j]?.isHeading) return 0
    const distance = Math.abs((i + 0.5) / before.length - (j + 0.5) / after.length)
    // A paragraph of a word or two can be anywhere by chance.
    return shared(i, j) / (weight + 2) - (isInOrder ? distance / 2 : 0)
  }
  const bestOf = (fits: number[]) => {
    const best = Math.max(...fits)
    return best < 0.25 ? -1 : fits.indexOf(best)
  }
  const sources = after.map(
    (_, j) => new Set([bestOf(before.map((_, i) => fit(i, j, b.weights[j])))]),
  )
  for (const i of before.keys())
    sources[bestOf(after.map((_, j) => fit(i, j, a.weights[i])))]?.add(i)
  for (const i of [...before.keys()].reverse()) {
    if (!before[i]?.isHeading || sources.some((from) => from.has(i))) continue
    for (const from of sources) if (from.has(i + 1)) from.add(i)
  }
  const matches = sources.map(
    (from, j): Match => ({
      before: [...from].filter((i) => i >= 0).sort((x, y) => x - y),
      after: [j],
    }),
  )
  // What was left out follows the paragraph before it. In a text with another order, it stands at the end.
  let last = isInOrder ? -1 : matches.length - 1
  for (const i of before.keys()) {
    const at = matches.findIndex((match) => match.before.includes(i))
    if (at < 0) matches.splice(++last, 0, { before: [i], after: [] })
    else if (isInOrder) last = at
  }
  return matches
}

/**
 * A translation keeps the order, the names and the numbers, and its paragraphs are about as long as the original ones.
 * That is not enough to say that something is missing, so every paragraph gets a partner.
 */
function fitByLength({ shared }: Weights, before: Paragraph[], after: Paragraph[]) {
  const lengths = (texts: Paragraph[]) => {
    const all = sum(texts.map(({ text }) => text.length)) || 1
    return texts.map(({ text }) => text.length / all)
  }
  const [a, b] = [lengths(before), lengths(after)]
  /** How well some paragraphs of both texts fit together, from the first ones on. */
  return (i: number, rows: number, j: number, columns: number): number => {
    if (rows === 0 || columns === 0) return -20
    let words = 0
    for (let row = i; row < i + rows; row++)
      for (let column = j; column < j + columns; column++) words += shared(row, column)
    const [long, short] = [sum(a.slice(i, i + rows)), sum(b.slice(j, j + columns))]
    return Math.min(words, 6) * 0.4 - Math.abs(Math.log(long / short)) - 0.5 * (rows + columns - 2)
  }
}

/** As many paragraphs can become one, or one as many. */
const most = 12
const steps = [
  [1, 1],
  [1, 0],
  [0, 1],
  ...Array.from({ length: most - 1 }, (_, more) => [
    [1, more + 2],
    [more + 2, 1],
  ]).flat(),
] as [number, number][]

/** Goes through both texts from top to bottom, and finds the pairs that fit best as a whole. */
function matchInOrder(rows: number, columns: number, fit: ReturnType<typeof fitByLength>): Match[] {
  const width = columns + 1
  const best = new Float64Array((rows + 1) * width).fill(Number.NEGATIVE_INFINITY)
  const from = new Uint8Array(best.length)
  best[0] = 0
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j <= columns; j++) {
      const now = best[i * width + j] as number
      for (const [index, [down, right]] of steps.entries()) {
        if (i + down > rows || j + right > columns) continue
        const next = (i + down) * width + j + right
        const value = now + fit(i, down, j, right)
        if (value <= (best[next] as number)) continue
        best[next] = value
        from[next] = index
      }
    }
  const range = (end: number, count: number) =>
    Array.from({ length: count }, (_, at) => end - count + at)
  const matches: Match[] = []
  for (let i = rows, j = columns; i > 0 || j > 0; ) {
    const [down, right] = steps[from[i * width + j] as number] as [number, number]
    matches.unshift({ before: range(i, down), after: range(j, right) })
    i -= down
    j -= right
  }
  return matches
}

/** The paragraphs that most of the names and numbers of another one come from, wherever they are. */
function sourcesOf({ a, b, shared }: Weights, j: number): number[] {
  const parts = a.weights.map((_, i) => shared(i, j) / (b.weights[j] || 1))
  const best = Math.max(...parts)
  const sources = parts.flatMap((part, i) => (part >= best * 0.75 ? [i] : []))
  // A name that is in many paragraphs says nothing about where a point comes from.
  return best < 0.08 || sources.length > 3 ? [] : sources
}

/** Tells whether two texts say the same in the same words. A translation keeps only names and numbers. */
const isSameLanguage = ({ b }: Weights) => sum(b.known) / (sum(b.weights) || 1) > 0.5

/** More pairs than any article has. Beyond that, finding them would keep a phone busy for seconds. */
const tooMany = 250_000

/** Finds out which paragraphs of two versions belong together. The newer one keeps its order, except for main points. */
export function matchTexts(before: Paragraph[], after: Paragraph[], isInOrder: boolean): Match[] {
  if (before.length * after.length > tooMany)
    return [{ before: [...before.keys()], after: [...after.keys()] }]
  const weights = weigh(before, after)
  if (isSameLanguage(weights)) return matchByWords(weights, before, after, isInOrder)
  if (isInOrder)
    return matchInOrder(before.length, after.length, fitByLength(weights, before, after))
  return after.map((_, j) => ({ before: sourcesOf(weights, j), after: [j] }))
}
