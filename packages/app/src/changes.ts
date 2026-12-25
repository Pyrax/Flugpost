import { type Change, diffWords, type Element, type Node, toText } from '@flugpost/core'
import { type Match, matchTexts } from './matching.ts'

/** Some paragraphs of a text beside the ones of its other version. One side is empty where that has nothing like it. */
export interface Part {
  before: Node[]
  after: Node[]
  /**
   * How much differs. With `words`, the words that only one side has are inside of `mark` elements, on both sides. A
   * text that was written anew has no marks, because nearly every word would have one.
   */
  differs: 'not' | 'words' | 'all'
}

/** Compares two versions of a text paragraph by paragraph, in the order of the newer one. */
export function compareTexts(before: Node[], after: Node[]): Part[] {
  const [a, b] = [unitsOf(before), unitsOf(after)]
  if (a.length + b.length === 0) return []
  // The main points of an article name the most important one first. A list that was one before keeps its order.
  const isInOrder = !isMostlyList(b) || isMostlyList(a)
  const matches = matchTexts(a.map(paragraphOf), b.map(paragraphOf), isInOrder)
  // One of them has no words, or they have none in common, such as points in another writing.
  if (matches.every((match) => match.before.length === 0 || match.after.length === 0))
    return [partOf(a, b)]
  const parts = together(matches)
  return (isInOrder ? withHeadings(parts, a, b) : parts).map((match) =>
    partOf(
      match.before.map((at) => a[at] as Element),
      match.after.map((at) => b[at] as Element),
    ),
  )
}

/** Compares two lines, such as titles. They belong together, whatever they say. */
export const compareLines = (before: string, after: string): Part =>
  partOf(lineOf(before), lineOf(after))
const lineOf = (text: string): Element[] => (text.trim() ? [{ tag: 'p', children: [text] }] : [])

const isList = (node: Node): node is Element =>
  typeof node === 'object' && (node.tag === 'ul' || node.tag === 'ol')

const stepOf = (list?: Element) => (list?.reversed ? -1 : 1)

/** What is compared: paragraphs, headings, and each item of a list. Pictures say nothing. */
export const unitsOf = (nodes: Node[]): Element[] =>
  nodes
    .flatMap((node): Node[] =>
      isList(node)
        ? node.children
            // There are line breaks between them, too.
            .filter((item) => typeof item === 'object')
            .map((item, at) => ({
              ...node,
              children: [item],
              start: (node.start ?? 1) + at * stepOf(node),
            }))
        : [node],
    )
    .filter((node): node is Element => typeof node === 'object' && toText([node]) !== '')

const isMostlyList = (units: Element[]) => units.filter(isList).length > units.length / 2

/** Puts the items of a list back together. */
export function joined(units: Element[]): Element[] {
  const result: Element[] = []
  for (const unit of units) {
    const last = result.at(-1)
    const next = (last?.start ?? 1) + (last?.children.length ?? 0) * stepOf(last)
    if (last && isList(unit) && last.tag === unit.tag && unit.start === next)
      result.splice(-1, 1, { ...last, children: [...last.children, ...unit.children] })
    else result.push(unit)
  }
  return result
}

/** Paragraphs that come from the same one share it, and those left out in a row are one gap. */
function together(matches: Match[]): Match[] {
  const result: Match[] = []
  for (const { before, after } of matches) {
    const last = result.at(-1)
    if (last && last.after.length + after.length === 0)
      last.before = [...last.before, ...before].sort((x, y) => x - y)
    else if (last && before.length > 0 && String(last.before) === String(before))
      last.after = [...last.after, ...after]
    else result.push({ before, after })
  }
  return result
}

const isHeading = (unit?: Element) => /^h\d$/.test(unit?.tag ?? '')

/** A heading belongs to what follows it. */
function withHeadings(matches: Match[], a: Element[], b: Element[]): Match[] {
  const result = matches.map(({ before, after }) => ({ before: [...before], after: [...after] }))
  for (const [at, { before, after }] of result.entries()) {
    const next = result[at + 1]
    // One that only the newer version has is no reason to tear a paragraph from its original.
    while (
      next?.after.length &&
      isHeading(b[after.at(-1) ?? -1]) &&
      !isHeading(a[before.at(-1) ?? -1])
    ) {
      next.after.unshift(after.pop() as number)
      if (after.length === 0) next.before = [...new Set([...before.splice(0), ...next.before])]
    }
    if (!next?.before.length) continue
    while (isHeading(a[before.at(-1) ?? -1]) && (before.length > 1 || after.length === 0))
      next.before.unshift(before.pop() as number)
  }
  return result.filter(({ before, after }) => before.length + after.length > 0)
}

const inline = new Set<Element['tag']>(['a', 'strong', 'em', 's', 'sub', 'sup', 'mark', 'code'])

/** Hands over every piece of the text in its order, and puts in its place what comes back. */
const replaceText = (nodes: Node[], replace: (text: string) => Node[]): Node[] =>
  nodes.flatMap((node): Node[] => {
    // Soft hyphens and accents of their own are not to be seen, and would make two words out of one.
    if (typeof node === 'string')
      return replace(node.normalize().replaceAll('\u00ad', '').replace(/\s+/g, ' '))
    const children = replaceText(node.children, replace)
    // The words of two blocks do not touch each other.
    if (!inline.has(node.tag)) replace(' ')
    // What the text itself highlights would look like a change.
    return node.tag === 'mark' ? children : [{ ...node, children }]
  })

export function plain(node: Element): string {
  let text = ''
  replaceText([node], (piece) => {
    text += piece
    return []
  })
  return text
}

const paragraphOf = (unit: Element) => ({ text: plain(unit), isHeading: isHeading(unit) })

const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** Another kind of quotation marks is no change. */
const bare = (text: string) =>
  text
    .replace(/[“”„«»]/g, '"')
    .replace(/[‘’‚]/g, "'")
    .replaceAll('…', '...')
    .replace(/\s/g, '')

/** Whether there is code or a table somewhere in it, where the spaces count. */
const hasSpaces = (nodes: Node[]): boolean =>
  nodes.some(
    (node) =>
      typeof node === 'object' &&
      (node.tag === 'pre' || node.tag === 'table' || hasSpaces(node.children)),
  )

export function partOf(before: Element[], after: Element[]): Part {
  const part = { before: joined(before), after: joined(after) }
  const [a, b] = [part.before.map(plain).join(''), part.after.map(plain).join('')]
  if (bare(a) === bare(b)) return { ...part, differs: 'not' }
  if (!a || !b || hasSpaces([...before, ...after])) return { ...part, differs: 'all' }
  const changes = withoutCrumbs(diffWords(a, b))
  const kept = changes.reduce((sum, it) => sum + (it.type === 'same' ? lettersIn(it.text) : 0), 0)
  const [short, long] = [lettersIn(a), lettersIn(b)].sort((x, y) => x - y) as [number, number]
  // Where most is different, marks would only be in the way. Where something was just cut out, they show what.
  if (kept <= long * (kept === short ? 0.3 : 0.6)) return { ...part, differs: 'all' }
  return {
    before: withMarks(part.before, piecesOf(changes, 'removed')),
    after: withMarks(part.after, piecesOf(changes, 'added')),
    differs: 'words',
  }
}

/** A small word that happens to be the same between two changes is no common ground. It only makes them harder to read. */
function withoutCrumbs(changes: Change[]): Change[] {
  return changes.flatMap((change, at): Change[] => {
    const { type, text } = change
    const isBetween = at > 0 && at < changes.length - 1
    if (type !== 'same' || !isBetween || lettersIn(text) > 3 || /\p{N}/u.test(text)) return [change]
    return [
      { type: 'removed', text },
      { type: 'added', text },
    ]
  })
}

interface Piece {
  text: string
  isMarked: boolean
}

/** One side of a comparison, in pieces that are only here or also in the other text. */
function piecesOf(changes: Change[], own: 'added' | 'removed'): Piece[] {
  const pieces: Piece[] = []
  for (const { type, text } of changes) {
    if (type !== 'same' && type !== own) continue
    const isMarked = type === own
    const last = pieces.at(-1)
    if (last?.isMarked === isMarked) last.text += text
    else pieces.push({ text, isMarked })
  }
  return pieces
}

/** Puts the changed words into `mark` elements. The pieces together are the whole text of the nodes. */
function withMarks(nodes: Node[], pieces: Piece[]): Node[] {
  let [at, used] = [0, 0]
  const marks = replaceText(nodes, (text) => {
    const result: Node[] = []
    for (let rest = text; rest; ) {
      const piece = pieces[at] ?? { text: rest, isMarked: false }
      const words = rest.slice(0, piece.text.length - used)
      rest = rest.slice(words.length)
      used += words.length
      if (used === piece.text.length) [at, used] = [at + 1, 0]
      result.push(...(piece.isMarked ? marked(words) : [words]))
    }
    return result
  })
  return marks.map(aroundFormula)
}

/** Within a formula, a browser would show neither a mark nor its words. So the whole formula gets it. */
function aroundFormula(node: Node): Node {
  if (typeof node === 'string') return node
  if (node.tag !== 'math') return { ...node, children: node.children.map(aroundFormula) }
  let isMarked = false
  const bare = (nodes: Node[]): Node[] =>
    nodes.flatMap((node) => {
      if (typeof node === 'string') return node
      if (node.tag !== 'mark') return { ...node, children: bare(node.children) }
      isMarked = true
      return node.children
    })
  const formula = { ...node, children: bare(node.children) }
  return isMarked ? { tag: 'mark', children: [formula] } : formula
}

/** The spaces around marked words and the signs before them stay without a mark, except for a currency. */
function marked(text: string): Node[] {
  const [, before = '', words = '', after = ''] =
    /^([^\p{L}\p{N}\p{Sc}%]*)(.*?)([\s,;:]*)$/su.exec(text) ?? []
  const mark: Element = { tag: 'mark', children: [words] }
  return [before, words && mark, after].filter((piece) => piece !== '')
}
