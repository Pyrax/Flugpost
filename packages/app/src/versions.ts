import {
  type Article,
  type Node,
  type Output,
  parseContent,
  toText,
  type Version,
} from '@flugpost/core'
import { compareLines, compareTexts, type Part } from './changes.ts'
import { withoutImage } from './content.ts'

/** The version that someone knows, if it is an older one. Else the one before the last edit. */
export function knownVersion({ versions, openedAt }: Output<'articles.versions'>): number {
  const known = versions.findIndex(({ at }) => at <= (openedAt ?? 0))
  return known > 0 ? known : 1
}

/** The whole text where it is known, and else what the feed sent. */
export function textOf({ whole, content }: Version, article: Article): Node[] {
  const nodes = parseContent(whole ?? content, article.url)
  return article.imageUrl ? withoutImage(nodes, article.imageUrl) : nodes
}

/** Paragraphs that stayed as they were, or that did not. */
export interface Block {
  isSame: boolean
  parts: Part[]
}

export interface Edits {
  /** Only when it is another one. */
  title?: Part
  blocks: Block[]
  /** The whole article is known for only one of the two, so this is about the beginning that the feed sent. */
  isBeginning: boolean
}

export function editsBetween(before: Version, after: Version, article: Article): Edits {
  const isBeginning = (before.whole === null) !== (after.whole === null)
  const read = (version: Version) =>
    textOf(isBeginning ? { ...version, whole: null } : version, article)
  const title = compareLines(before.title, after.title)
  const blocks: Block[] = []
  for (const part of partsOf(read(before), read(after))) {
    const isSame = part.differs === 'not'
    const last = blocks.at(-1)
    if (last?.isSame === isSame) last.parts.push(part)
    else blocks.push({ isSame, parts: [part] })
  }
  return { title: title.differs === 'not' ? undefined : title, blocks, isBeginning }
}

/** An edit leaves most paragraphs as they are. Only what is between those has to be compared. */
function partsOf(before: Node[], after: Node[]): Part[] {
  const [a, b] = [before, after].map((nodes) =>
    nodes.flatMap((node) => {
      const text = toText([node]).replace(/\s+/g, ' ').trim()
      return text ? [{ node, text }] : []
    }),
  ) as [Paragraph[], Paragraph[]]
  const parts: Part[] = []
  let [i, j] = [0, 0]
  for (const [x, y] of [...sharedBy(a, b), [a.length, b.length] as const]) {
    parts.push(...between(a.slice(i, x), b.slice(j, y)))
    const [was, is] = [a[x], b[y]]
    if (was && is) parts.push({ before: [was.node], after: [is.node], differs: 'not' })
    ;[i, j] = [x + 1, y + 1]
  }
  return parts
}

interface Paragraph {
  node: Node
  text: string
}

function between(a: Paragraph[], b: Paragraph[]): Part[] {
  const [before, after] = [a.map(({ node }) => node), b.map(({ node }) => node)]
  if (a.length > 0 && b.length > 0) return compareTexts(before, after)
  return a.length + b.length > 0 ? [{ before, after, differs: 'all' }] : []
}

/** The positions of the paragraphs that both texts have, in the same order: the longest common sequence. */
function sharedBy(a: Paragraph[], b: Paragraph[]): [number, number][] {
  // Nobody writes so much. The table would take too much memory on a phone.
  if (a.length * b.length > 4_000_000) return []
  const width = b.length + 1
  const table = new Uint16Array((a.length + 1) * width)
  const at = (i: number, j: number) => table[i * width + j] as number
  const isSame = (i: number, j: number) => a[i]?.text === b[j]?.text
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * width + j] = isSame(i, j)
        ? at(i + 1, j + 1) + 1
        : Math.max(at(i + 1, j), at(i, j + 1))
  const pairs: [number, number][] = []
  let [i, j] = [0, 0]
  while (i < a.length && j < b.length) {
    if (isSame(i, j)) pairs.push([i++, j++])
    else if (at(i + 1, j) >= at(i, j + 1)) i++
    else j++
  }
  return pairs
}
