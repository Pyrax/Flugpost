import {
  type Article,
  type Element,
  type Node,
  type Output,
  parseContent,
  splitWords,
  type Version,
} from '@flugpost/core'
import { compareLines, compareTexts, joined, type Part, partOf, unitsOf } from './changes.ts'
import { plain } from './merged.ts'
import { withoutImage } from './photo.ts'

/** The position of the version that someone has read, if it is an older one. Else of the one before the last edit. */
export function knownVersion({ versions, knownAt }: Output<'articles.versions'>) {
  if (knownAt === null) return { index: 1, isRead: false }
  // The oldest one may have got its whole text only after it was read.
  const known = versions.findIndex(
    ({ at }, index) => at <= knownAt || index === versions.length - 1,
  )
  return known > 0 ? { index: known, isRead: true } : { index: 1, isRead: false }
}

/** The whole text where it is known, and else what the feed sent. The picture at its top is above it already. */
export function textOf(
  { whole, content }: Version,
  { url, imageUrl }: Pick<Article, 'url' | 'imageUrl'>,
): Node[] {
  const nodes = parseContent(whole ?? content, url)
  return imageUrl ? withoutImage(nodes, imageUrl) : nodes
}

/** Paragraphs that stayed as they were, or that did not. */
export interface Block {
  isSame: boolean
  parts: Part[]
}

/** The text of a block in the newer version, with its lists in one piece again. */
export const textIn = ({ parts }: Block): Node[] =>
  joined(parts.flatMap(({ after }) => after as Element[]))

export interface Edits {
  /** Only when it is another one. */
  title?: Part
  blocks: Block[]
  /** This is about what the feed sent, because the whole article is known for only one of the two, or the same. */
  isFeed?: 'unknown' | 'same'
}

export function editsBetween(before: Version, after: Version, url: string | null): Edits {
  const line = compareLines(before.title, after.title)
  const title = line.differs === 'not' ? undefined : line
  const read = (html: string) => parseContent(html, url)
  const feed = () => blocksOf(read(before.content), read(after.content))
  if (before.whole === null || after.whole === null)
    return {
      title,
      blocks: feed(),
      isFeed: before.whole === after.whole ? undefined : 'unknown',
    }
  const blocks = blocksOf(read(before.whole), read(after.whole))
  if (!blocks.every(({ isSame }) => isSame)) return { title, blocks }
  const edited = feed()
  return edited.every(({ isSame }) => isSame)
    ? { title, blocks }
    : { title, blocks: edited, isFeed: 'same' }
}

function blocksOf(before: Node[], after: Node[]): Block[] {
  const blocks: Block[] = []
  for (const part of partsOf(before, after)) {
    const isSame = part.differs === 'not'
    const last = blocks.at(-1)
    if (last?.isSame === isSame) last.parts.push(part)
    else blocks.push({ isSame, parts: [part] })
  }
  return blocks
}

/**
 * An edit leaves most paragraphs as they are, and changes a few words in others. So those that are the same are found
 * first, then those that are much alike, and only what is left between them is compared as a text that was written anew.
 */
function partsOf(before: Node[], after: Node[]): Part[] {
  const [a, b] = [unitsOf(before).map(paragraphOf), unitsOf(after).map(paragraphOf)]
  const isSame = (x: Paragraph, y: Paragraph) => Number(x.text === y.text)
  return partsBetween(a, b, pairsOf(a, b, isSame), (c, d) =>
    partsBetween(c, d, pairsOf(c, d, likeness), (e, f) =>
      e.length > 0 && f.length > 0
        ? compareTexts(nodesOf(e), nodesOf(f))
        : e.length + f.length > 0
          ? [partOf(nodesOf(e), nodesOf(f))]
          : [],
    ),
  )
}

interface Paragraph {
  node: Element
  text: string
  words: Set<string>
}

function paragraphOf(node: Element): Paragraph {
  const text = plain(node).trim()
  const words = splitWords(text.toLowerCase()).filter((word) => /[\p{L}\p{N}]/u.test(word))
  return { node, text, words: new Set(words) }
}

const nodesOf = (paragraphs: Paragraph[]) => paragraphs.map(({ node }) => node)

/** How many of their words two paragraphs share, from 0 to 1. With less than half, they are not the same one. */
function likeness({ words: a }: Paragraph, { words: b }: Paragraph): number {
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  const share = (2 * shared) / (a.size + b.size || 1)
  return share < 0.5 ? 0 : share
}

type Pair = [number, number]

function partsBetween(
  a: Paragraph[],
  b: Paragraph[],
  pairs: Pair[],
  between: (a: Paragraph[], b: Paragraph[]) => Part[],
): Part[] {
  const parts: Part[] = []
  let [i, j] = [0, 0]
  for (const [x, y] of [...pairs, [a.length, b.length] as Pair]) {
    parts.push(...between(a.slice(i, x), b.slice(j, y)))
    parts.push(
      ...(x < a.length ? [partOf(nodesOf(a.slice(x, x + 1)), nodesOf(b.slice(y, y + 1)))] : []),
    )
    ;[i, j] = [x + 1, y + 1]
  }
  return parts
}

/** Nobody writes so many paragraphs. The table would take too much memory on a phone. */
const maxTable = 1_000_000

/** The positions of paragraphs that belong together, in the same order in both texts and as much alike as possible. */
function pairsOf(
  a: Paragraph[],
  b: Paragraph[],
  weigh: (a: Paragraph, b: Paragraph) => number,
): Pair[] {
  if (a.length * b.length > maxTable) return []
  const width = b.length + 1
  const best = new Float64Array((a.length + 1) * width)
  const at = (i: number, j: number) => best[i * width + j] as number
  const isPair = new Uint8Array(best.length)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      const weight = weigh(a[i] as Paragraph, b[j] as Paragraph)
      const together = weight > 0 ? weight + at(i + 1, j + 1) : 0
      const apart = Math.max(at(i + 1, j), at(i, j + 1))
      isPair[i * width + j] = Number(together > 0 && together >= apart)
      best[i * width + j] = Math.max(together, apart)
    }
  const pairs: Pair[] = []
  let [i, j] = [0, 0]
  while (i < a.length && j < b.length) {
    if (isPair[i * width + j]) pairs.push([i++, j++])
    else if (at(i + 1, j) >= at(i, j + 1)) i++
    else j++
  }
  return pairs
}
