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

function partsOf(before: Node[], after: Node[]): Part[] {
  const [was, is] = [toText(before), toText(after)]
  if (was && is) return compareTexts(before, after)
  return was || is ? [{ before: was ? before : [], after: is ? after : [], differs: 'all' }] : []
}
