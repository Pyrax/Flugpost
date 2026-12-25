import { type Element, type Node, toText } from '@flugpost/core'
import { type Match, matchTexts } from './matching.ts'
import { inOne, isHeading, isSame, plain } from './merged.ts'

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

const paragraphOf = (unit: Element) => ({ text: plain(unit), isHeading: isHeading(unit) })

export function partOf(before: Element[], after: Element[]): Part {
  const part = { before: joined(before), after: joined(after) }
  if (isSame(before, after)) return { ...part, differs: 'not' }
  const one = inOne(part.before, part.after)
  return one ? { ...part, after: one, differs: 'words' } : { ...part, differs: 'all' }
}
