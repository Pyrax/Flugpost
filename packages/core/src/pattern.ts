/**
 * Regular expressions whose time grows only with the length of the text. Those of JavaScript can take hours for a text
 * that was made for it, and on a server everyone chooses patterns and feeds freely. Look-around and back-references,
 * which cause this, do not exist here.
 */
type Node =
  | { kind: 'char'; source: string }
  | { kind: 'check'; source: string }
  | { kind: 'all'; parts: Node[] }
  | { kind: 'any'; parts: Node[] }
  | { kind: 'repeat'; part: Node; min: number; max: number }

type Step =
  | { does: 'read'; test(char: string): boolean }
  | { does: 'check'; test(before: string | undefined, after: string | undefined): boolean }
  | { does: 'go'; to: number[] }
  | { does: 'match' }

const maxSteps = 1500

export type Pattern = { test(text: string): boolean }

/** Undefined when the pattern has a mistake or needs something that does not exist here. */
export function compilePattern(source: string): Pattern | undefined {
  if (source.length > 200) return undefined
  try {
    // Finds every mistake, so that reading it below can trust the syntax.
    new RegExp(source, 'iu')
    const steps: Step[] = []
    write(read(source), steps)
    steps.push({ does: 'match' })
    return { test: (text) => run(steps, text) }
  } catch {
    return undefined
  }
}

function read(source: string): Node {
  const chars = [...source]
  let at = 0
  /** From "[" to its "]". One with a backslash belongs to it. */
  const brackets = () => {
    const start = at
    while (chars[at] !== ']') at += chars[at] === '\\' ? 2 : 1
    at++
    return chars.slice(start, at).join('')
  }
  const options = (): Node => {
    const parts: Node[] = [sequence()]
    while (chars[at] === '|') {
      at++
      parts.push(sequence())
    }
    return parts.length === 1 ? (parts[0] as Node) : { kind: 'any', parts }
  }
  const sequence = (): Node => {
    const parts: Node[] = []
    while (at < chars.length && chars[at] !== '|' && chars[at] !== ')') parts.push(quantified())
    return { kind: 'all', parts }
  }
  const quantified = (): Node => {
    const part = atom()
    const range = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/.exec(chars.slice(at, at + 20).join(''))
    if (!range) return part
    at += range[0].length
    const [, sign, from, comma, to] = range
    const min = sign ? Number(sign === '+') : Number(from)
    const max = sign ? (sign === '?' ? 1 : Infinity) : to ? Number(to) : comma ? Infinity : min
    return { kind: 'repeat', part, min, max }
  }
  const atom = (): Node => {
    const char = chars[at] as string
    if (char === '(') {
      const start = /^\((?:\?:|\?<[^=!>][^>]*>|(?!\?))/.exec(chars.slice(at).join(''))
      if (!start) throw new Error('Look-around does not exist here')
      at += [...start[0]].length
      const inside = options()
      at++
      return inside
    }
    if (char === '[') return { kind: 'char', source: brackets() }
    at++
    if (char === '^' || char === '$') return { kind: 'check', source: char }
    if (char !== '\\') return { kind: 'char', source: char }
    const name = chars[at++] as string
    if (/[1-9k]/.test(name)) throw new Error('Back-references do not exist here')
    if (name === 'b' || name === 'B') return { kind: 'check', source: `\\${name}` }
    const rest = /^(?:\{[^}]*\})/.exec(chars.slice(at).join(''))?.[0] ?? ''
    if (/[pPu]/.test(name) && rest) {
      at += rest.length
      return { kind: 'char', source: `\\${name}${rest}` }
    }
    const length = { u: 4, x: 2, c: 1 }[name] ?? 0
    at += length
    return { kind: 'char', source: `\\${name}${chars.slice(at - length, at).join('')}` }
  }
  return options()
}

function write(node: Node, steps: Step[]): void {
  if (steps.length > maxSteps) throw new Error('This pattern is too large')
  if (node.kind === 'char') steps.push({ does: 'read', test: remembered(node.source) })
  else if (node.kind === 'check') steps.push({ does: 'check', test: checks[node.source] as never })
  else if (node.kind === 'all') for (const part of node.parts) write(part, steps)
  else if (node.kind === 'any') {
    const fork = { does: 'go' as const, to: [] as number[] }
    steps.push(fork)
    const ends = node.parts.map((part) => {
      fork.to.push(steps.length)
      write(part, steps)
      const end = { does: 'go' as const, to: [] as number[] }
      steps.push(end)
      return end
    })
    for (const end of ends) end.to.push(steps.length)
  } else {
    const { part, min, max } = node
    for (let count = 0; count < min; count++) write(part, steps)
    const skips: { does: 'go'; to: number[] }[] = []
    for (let count = min; count < (max === Infinity ? min + 1 : max); count++) {
      const skip = { does: 'go' as const, to: [steps.length + 1] }
      skips.push(skip)
      steps.push(skip)
      const start = steps.length - 1
      write(part, steps)
      if (max === Infinity) steps.push({ does: 'go', to: [start] })
    }
    for (const skip of skips) skip.to.push(steps.length)
  }
}

/** JavaScript still decides about single characters. Texts repeat few of them, so its answers are kept. */
function remembered(source: string): (char: string) => boolean {
  const pattern = new RegExp(`^(?:${source})$`, 'iu')
  const known = new Map<string, boolean>()
  return (char) => {
    let answer = known.get(char)
    if (answer === undefined) {
      answer = pattern.test(char)
      if (known.size < 2000) known.set(char, answer)
    }
    return answer
  }
}

const isWord = (char: string | undefined) => char !== undefined && /\w/iu.test(char)
const checks: Record<string, (before?: string, after?: string) => boolean> = {
  '^': (before) => before === undefined,
  $: (_, after) => after === undefined,
  '\\b': (before, after) => isWord(before) !== isWord(after),
  '\\B': (before, after) => isWord(before) === isWord(after),
}

/** The next character that a way through the pattern can begin with. */
function nextStart([first]: Step[], chars: string[], from: number): number {
  let at = from
  if (first?.does === 'read') while (at < chars.length && !first.test(chars[at] as string)) at++
  return at
}

/** Follows every way through the pattern at once, so each character is read a single time. */
function run(steps: Step[], text: string): boolean {
  const chars = [...text]
  const seen = new Int32Array(steps.length).fill(-1)
  let now: number[] = []
  for (let at = 0; at <= chars.length; at++) {
    if (now.length === 0) at = nextStart(steps, chars, at)
    const next: number[] = []
    now.push(0)
    while (now.length > 0) {
      const index = now.pop() as number
      if (seen[index] === at) continue
      seen[index] = at
      const step = steps[index] as Step
      if (step.does === 'match') return true
      if (step.does === 'go') now.push(...step.to)
      else if (step.does === 'check') {
        if (step.test(chars[at - 1], chars[at])) now.push(index + 1)
      } else if (at < chars.length && step.test(chars[at] as string)) next.push(index + 1)
    }
    now = next
  }
  return false
}
