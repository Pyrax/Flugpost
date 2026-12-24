import { type Change, diffWords, type Element, type Node, toText } from '@flugpost/core'
import { type Match, matchTexts } from './matching.ts'

/** Some paragraphs of a text beside the ones of its other version. One side is empty where that has nothing like it. */
export interface Part {
  before: Node[]
  after: Node[]
  /**
   * How much differs. With `words`, the words that only one side has are inside of `mark` elements. A text that was
   * written anew has no marks, because nearly every word would have one.
   */
  differs: 'not' | 'words' | 'all'
}

/** Compares two versions of a text paragraph by paragraph, in the order of the newer one. */
export function compareTexts(before: Node[], after: Node[]): Part[] {
  const [a, b] = [unitsOf(before), unitsOf(after)]
  if (a.length === 0 || b.length === 0) return []
  // The main points of an article name the most important one first. A list that was one before keeps its order.
  const isInOrder = !isMostlyList(b) || isMostlyList(a)
  const { matches } = matchTexts(a.map(plain), b.map(plain), isInOrder)
  // Points without any word of the original, such as in another writing.
  if (matches.every((match) => match.before.length === 0 || match.after.length === 0))
    return [partOf(a, b)]
  return withHeadings(together(matches), a).map((match) =>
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

/** What is compared: paragraphs, headings, and each item of a list. Pictures say nothing. */
export const unitsOf = (nodes: Node[]): Element[] =>
  nodes
    .flatMap((node): Node[] =>
      isList(node)
        ? node.children.map((item, at) => ({ ...node, children: [item], start: at + 1 }))
        : [node],
    )
    .filter((node): node is Element => typeof node === 'object' && toText([node]) !== '')

const isMostlyList = (units: Element[]) => units.filter(isList).length > units.length / 2

/** Puts the items of a list back together. */
export function joined(units: Element[]): Element[] {
  const result: Element[] = []
  for (const unit of units) {
    const last = result.at(-1)
    const next = (last?.start ?? 1) + (last?.children.length ?? 0)
    if (last && isList(unit) && last.tag === unit.tag && unit.start === next)
      result.splice(-1, 1, { ...last, children: [...last.children, ...unit.children] })
    else result.push(unit)
  }
  return result
}

/** Points that come from the same paragraph share it. */
function together(matches: Match[]): Match[] {
  const result: Match[] = []
  for (const { before, after } of matches) {
    const last = result.at(-1)
    if (last && before.length > 0 && String(last.before) === String(before))
      last.after = [...last.after, ...after]
    else result.push({ before, after })
  }
  return result
}

const isHeading = (unit?: Element) => /^h\d$/.test(unit?.tag ?? '')

/** A heading of the original belongs to what follows it. */
function withHeadings(matches: Match[], units: Element[]): Match[] {
  const result = matches.map(({ before, after }) => ({ before: [...before], after }))
  for (const [at, { before, after }] of result.entries()) {
    const next = result[at + 1]
    if (!next?.before.length) continue
    while (isHeading(units[before.at(-1) ?? -1]) && (before.length > 1 || after.length === 0))
      next.before.unshift(before.pop() as number)
  }
  return result.filter(({ before, after }) => before.length + after.length > 0)
}

const inline = new Set<Element['tag']>(['a', 'strong', 'em', 's', 'sub', 'sup', 'mark', 'code'])

/** Hands over every piece of the text in its order, and puts in its place what comes back. */
const replaceText = (nodes: Node[], replace: (text: string) => Node[]): Node[] =>
  nodes.flatMap((node): Node[] => {
    if (typeof node === 'string') return replace(node.replace(/\s+/g, ' '))
    const children = replaceText(node.children, replace)
    // The words of two blocks do not touch each other.
    if (!inline.has(node.tag)) replace(' ')
    return [{ ...node, children }]
  })

export function plain(node: Element): string {
  let text = ''
  replaceText([node], (piece) => {
    text += piece
    return []
  })
  return text
}

const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

export function partOf(before: Element[], after: Element[]): Part {
  const [a, b] = [before.map(plain).join(''), after.map(plain).join('')]
  const part = { before: joined(before), after: joined(after) }
  if (a.trim() === b.trim()) return { ...part, differs: 'not' }
  // Nothing is marked in code and tables, where the spaces count.
  const isPlain = [...before, ...after].every(({ tag }) => tag !== 'pre' && tag !== 'table')
  if (!a || !b || !isPlain) return { ...part, differs: 'all' }
  const changes = withoutCrumbs(diffWords(a, b))
  const kept = changes.reduce((sum, it) => sum + (it.type === 'same' ? lettersIn(it.text) : 0), 0)
  /** Where most of a side is different, marks would only be in the way. */
  const isMarked = (text: string) => kept > lettersIn(text) * 0.6
  if (!isMarked(b)) return { ...part, differs: 'all' }
  return {
    before: isMarked(a) ? withMarks(part.before, piecesOf(changes, 'removed')) : part.before,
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
  return replaceText(nodes, (text) => {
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
}

/** The spaces around marked words and the signs before them stay without a mark. */
function marked(text: string): Node[] {
  const [, before = '', words = '', after = ''] =
    /^([^\p{L}\p{N}]*)(.*?)([\s,;:]*)$/su.exec(text) ?? []
  const mark: Element = { tag: 'mark', children: [words] }
  return [before, words && mark, after].filter((piece) => piece !== '')
}
