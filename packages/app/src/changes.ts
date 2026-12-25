import { type Change, diffWords, type Element, type Node, toText } from '@flugpost/core'
import { hasSpaces } from './content.ts'
import { type Match, matchTexts } from './matching.ts'

/** Some paragraphs of a text beside the ones of its other version. One side is empty where that has nothing like it. */
export interface Part {
  before: Node[]
  after: Node[]
  /**
   * How much differs. With `words`, `after` shows both versions in one: new words are in `mark` elements, and those that
   * went are where they were, in an `s` within a `mark`. A text that was written anew has no marks, because nearly every
   * word would have one.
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

/** Whether there is code or a table somewhere in it, where the spaces count, or a formula, which can hold no words. */
const isFixed = (nodes: Node[]): boolean =>
  nodes.some(
    (node) =>
      typeof node === 'object' &&
      (['pre', 'table', 'math'].includes(node.tag) || isFixed(node.children)),
  )

export function partOf(before: Element[], after: Element[]): Part {
  const part = { before: joined(before), after: joined(after) }
  const [a, b] = [
    part.before.map(plain).join('').trimEnd(),
    part.after.map(plain).join('').trimEnd(),
  ]
  if (bare(a) === bare(b)) return { ...part, differs: 'not' }
  if (!a || !b || isFixed([...before, ...after])) return { ...part, differs: 'all' }
  const changes = withoutCrumbs(diffWords(a, b))
  const kept = changes.reduce((sum, it) => sum + (it.type === 'same' ? lettersIn(it.text) : 0), 0)
  const [short, long] = [lettersIn(a), lettersIn(b)].sort((x, y) => x - y) as [number, number]
  // Where much is different, one version in the other would be hard to read. Something that was just cut out is not.
  if (kept < short * 0.7 || kept < long * 0.3) return { ...part, differs: 'all' }
  return { before: part.before, after: inOne(part.after, piecesOf(changes)), differs: 'words' }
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
  type: Change['type']
}

/** The pieces of both texts in the order of the newer one. What went stands before what came in its place. */
function piecesOf(changes: Change[]): Piece[] {
  const pieces: Piece[] = []
  let [removed, added] = ['', '']
  const flush = () => {
    if (removed) pieces.push({ text: removed, type: 'removed' })
    if (added) pieces.push({ text: added, type: 'added' })
    ;[removed, added] = ['', '']
  }
  for (const { type, text } of changes) {
    if (type === 'removed') removed += text
    else if (type === 'added') added += text
    else {
      flush()
      pieces.push({ text, type })
    }
  }
  flush()
  return pieces
}

/** Marks what is new, and puts what went where it was. The other pieces together are the whole text of the nodes. */
function inOne(nodes: Node[], pieces: Piece[]): Node[] {
  let [at, used] = [0, 0]
  const gone = (): Node[] => {
    const piece = pieces[at]
    if (piece?.type !== 'removed') return []
    const next = pieces[++at]
    return struck(piece.text, next?.type === 'added' ? next.text : '')
  }
  // Between two paragraphs, there is no place for words. They begin the second one.
  let late: Node[] = []
  return replaceText(nodes, (text) => {
    const result = [...late, ...(late.length > 0 ? [' '] : []), ...gone()]
    for (let rest = text; rest; ) {
      const piece = pieces[at] ?? { text: rest, type: 'same' }
      const words = rest.slice(0, piece.text.length - used)
      rest = rest.slice(words.length)
      used += words.length
      result.push(...(piece.type === 'added' ? marked(words) : [words]))
      if (used < piece.text.length) continue
      ;[at, used] = [at + 1, 0]
      result.push(...gone())
    }
    late = text === ' ' ? result.filter((node) => node !== ' ') : []
    return late.length > 0 ? [' '] : result
  })
}

/** Words that went. Other signs alone are not worth a look. */
function struck(text: string, next: string): Node[] {
  if (!/[\p{L}\p{N}\p{Sc}%]/u.test(text)) return []
  const [, before = '', words = '', after = ''] = /^(\s*)(.*?)(\s*)$/su.exec(text) ?? []
  // Two signs in a row would look like a mistake.
  const shown = /^[^\p{L}\p{N}\p{Sc}\s]/u.test(next) ? words.replace(/[.,;:!?。、]+$/u, '') : words
  const mark: Element = { tag: 'mark', children: [{ tag: 's', children: [shown] }] }
  // What came in their place may have its space behind it.
  const space = after || (/^[\p{L}\p{N}\p{Sc}]/u.test(next) && hasSpaces(next) ? ' ' : '')
  return [before, mark, space].filter((piece) => piece !== '')
}

/** The spaces around marked words and the signs before them stay without a mark, except for a currency. */
function marked(text: string): Node[] {
  const [, before = '', words = '', after = ''] =
    /^([^\p{L}\p{N}\p{Sc}%]*)(.*?)([\s,;:]*)$/su.exec(text) ?? []
  const mark: Element = { tag: 'mark', children: [words] }
  return [before, words && mark, after].filter((piece) => piece !== '')
}
