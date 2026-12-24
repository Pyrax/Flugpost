import { splitWords } from '@flugpost/core'

/** Paragraphs that belong together, by their numbers. One side is empty where the other text has nothing like it. */
export interface Match {
  before: number[]
  after: number[]
}

/** The words of a paragraph in a shape that survives another ending, another spelling and often another language. */
const stemsOf = (text: string) =>
  new Set(
    splitWords(
      text
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        // 1.140 and 1,140 are the same number.
        .replace(/(\d)[.,'’\s](?=\d{3}(?!\d))/g, '$1'),
    ).flatMap((word) => (/[\p{L}\p{N}]/u.test(word) ? [word.slice(0, 5)] : [])),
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
function weigh(before: string[], after: string[]) {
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

/** How well some paragraphs of both texts fit together, from the first ones on. */
type Fit = (i: number, rows: number, j: number, columns: number) => number

/** Two texts in the same language share most words where they say the same. Any two paragraphs share a few. */
function fitByWords({ a, b, shared }: Weights): Fit {
  const chance = 0.25
  /** What was found elsewhere is not missing. It stays with its neighbors. */
  const loss = ({ weights, known }: Side, at: number) =>
    Math.min(0, (weights[at] ?? 0) / 2 - (known[at] ?? 0))
  return (i, rows, j, columns) => {
    // Of two ways that are about as good, the one with more pairs wins.
    let fit = rows * columns === 1 ? 0 : -0.3
    if (columns === 0) return fit + loss(a, i)
    if (rows === 0) return fit + loss(b, j)
    for (let row = i; row < i + rows; row++)
      for (let column = j; column < j + columns; column++)
        fit += shared(row, column) - chance * Math.min(a.weights[row] ?? 0, b.weights[column] ?? 0)
    return fit
  }
}

/**
 * A translation keeps the order, the names and the numbers, and its paragraphs are about as long as the original ones.
 * That is not enough to say that something is missing, so every paragraph gets a partner.
 */
function fitByLength({ shared }: Weights, before: string[], after: string[]): Fit {
  const lengths = (texts: string[]) => {
    const all = sum(texts.map(({ length }) => length)) || 1
    return texts.map(({ length }) => length / all)
  }
  const [a, b] = [lengths(before), lengths(after)]
  return (i, rows, j, columns) => {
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
function matchInOrder(rows: number, columns: number, fit: Fit): Match[] {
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

/** The paragraphs that most of the words of another one come from, wherever they are. */
function sourcesOf({ a, b, shared }: Weights, j: number, least: number): number[] {
  const parts = a.weights.map((_, i) => shared(i, j) / (b.weights[j] || 1))
  const best = Math.max(...parts)
  return best < least ? [] : parts.flatMap((part, i) => (part >= best * 0.75 ? [i] : []))
}

/** Tells whether two texts say the same in the same words. A translation keeps only names and numbers. */
const isSameLanguage = ({ b }: Weights) => sum(b.known) / (sum(b.weights) || 1) > 0.5

/** More pairs than any article has. Beyond that, finding them would keep a phone busy for seconds. */
const tooMany = 250_000

export function matchTexts(
  before: string[],
  after: string[],
  isInOrder: boolean,
): { matches: Match[]; isSame: boolean } {
  if (before.length * after.length > tooMany)
    return { matches: [{ before: [...before.keys()], after: [...after.keys()] }], isSame: false }
  const weights = weigh(before, after)
  const isSame = isSameLanguage(weights)
  const matches = !isInOrder
    ? after.map(
        (_, j): Match => ({ before: sourcesOf(weights, j, isSame ? 0.25 : 0.08), after: [j] }),
      )
    : matchInOrder(
        before.length,
        after.length,
        isSame ? fitByWords(weights) : fitByLength(weights, before, after),
      )
  return { matches, isSame }
}
