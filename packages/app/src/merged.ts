import { type Change, diffWords, type Element, type Node, splitWords } from '@flugpost/core'
import { hasSpaces } from './content.ts'

export const isHeading = (unit?: Element) => /^h\d$/.test(unit?.tag ?? '')

const inline = new Set<Element['tag']>(['a', 'strong', 'em', 's', 'sub', 'sup', 'mark', 'code'])

/**
 * Hands over every piece of the text in its order, and puts in its place what comes back. Between two blocks, it hands
 * over a line break, and nothing can take its place.
 */
const replaceText = (
  nodes: Node[],
  replace: (text: string, isInHeading: boolean) => Node[],
  isInHeading = false,
): Node[] =>
  nodes.flatMap((node): Node[] => {
    // Soft hyphens and accents of their own are not to be seen, and would make two words out of one.
    if (typeof node === 'string')
      return replace(node.normalize().replaceAll('\u00ad', '').replace(/\s+/g, ' '), isInHeading)
    const children = replaceText(node.children, replace, isInHeading || isHeading(node))
    if (!inline.has(node.tag)) replace('\n', isInHeading)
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

const lettersIn = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

const textOf = (nodes: Element[]) => nodes.map(plain).join('').trimEnd()

/** Another kind of quotation marks or apostrophes is no change, and would make changes out of the words beside them. */
const alike = (text: string) => text.replace(/[“”„«»]/g, '"').replace(/[‘’‚]/g, "'")

const bare = (text: string) => alike(text).replaceAll('…', '...').replace(/\s/g, '')

export const isSame = (before: Element[], after: Element[]) =>
  bare(textOf(before)) === bare(textOf(after))

/** Whether there is code or a table somewhere in it, where the spaces count, or a formula, which can hold no words. */
const isFixed = (nodes: Node[]): boolean =>
  nodes.some(
    (node) =>
      typeof node === 'object' &&
      (['pre', 'table', 'math'].includes(node.tag) || isFixed(node.children)),
  )

/** Both versions in one text, if someone can still read that. */
export function inOne(before: Element[], after: Element[]): Node[] | undefined {
  if (isFixed([...before, ...after])) return undefined
  const [a, b] = [withoutHeadings(before), withoutHeadings(after)]
  const [above, now] = [before.slice(0, -a.length), after.slice(0, -b.length)]
  if (a.length * b.length === 0 || above.length + now.length === 0) return merged(before, after)
  const body = isSame(a, b) ? b : merged(a, b)
  if (!body) return undefined
  // A heading is short, so there it does not matter how much of it is new.
  const gone = above.map((it) => ({ ...it, children: struck(it.children) }))
  return [...(now.length > 0 ? (merged(above, now, true) ?? now) : gone), ...body]
}

const withoutHeadings = (units: Element[]) =>
  units.slice(units.findIndex((unit) => !isHeading(unit)) >>> 0)

function merged(before: Element[], after: Element[], isShort = false): Node[] | undefined {
  const [a, b] = [textOf(before), textOf(after)]
  // Where only a sign is another one, it is easier to see together with its word.
  for (const split of [splitWords, (text: string) => text.split(/(\s+)/)]) {
    const changes = withoutCrumbs(diffWords(alike(a), alike(b), split))
    if (!isShort && !isClose(changes, a, b)) return undefined
    const result = withMarks(before, after, piecesOf(changes, a, b))
    if (hasMarks(result)) return result
  }
  return undefined
}

/** Where much is different, one version in the other is hard to read. Where something was just cut out, it is not. */
function isClose(changes: Change[], a: string, b: string): boolean {
  const kept = changes.reduce((sum, it) => sum + (it.type === 'same' ? lettersIn(it.text) : 0), 0)
  const [short, long] = [lettersIn(a), lettersIn(b)].sort((x, y) => x - y) as [number, number]
  return kept >= short * 0.7 && kept >= long * 0.3
}

/** A small word that happens to be the same between two changes is no common ground. It only makes them harder to read. */
function withoutCrumbs(changes: Change[]): Change[] {
  return changes.flatMap((change, at): Change[] => {
    const { type, text } = change
    const isBetween = at > 0 && at < changes.length - 1
    if (type !== 'same' || !isBetween || lettersIn(text) > 3 || /[\p{N}\n]/u.test(text))
      return [change]
    return [
      { type: 'removed', text },
      { type: 'added', text },
    ]
  })
}

/** Some of the newer text, and what was before it in the older one and went. */
interface Piece {
  gone: string
  /** Where that begins in the older text. */
  from: number
  text: string
  isNew: boolean
}

function piecesOf(changes: Change[], a: string, b: string): Piece[] {
  const pieces: Piece[] = [{ gone: '', from: 0, text: '', isNew: false }]
  let [inA, inB] = [0, 0]
  for (const { type, text } of changes) {
    const last = pieces.at(-1) as Piece
    const isNew = type !== 'same'
    const piece = isNew && last.isNew ? last : { gone: '', from: inA, text: '', isNew }
    if (piece !== last) pieces.push(piece)
    // The words come from the texts themselves, with the signs that these have.
    if (type === 'removed') piece.gone += a.slice(inA, inA + text.length)
    else piece.text += b.slice(inB, inB + text.length)
    if (type !== 'added') inA += text.length
    if (type !== 'removed') inB += text.length
  }
  return pieces
}

/** Hands out the pieces along the newer text: each one without words where it begins, and then its words. */
function along(pieces: Piece[]) {
  let [at, used] = [0, 0]
  return (text: string) => {
    const result: { piece: Piece; words: string }[] = []
    for (let rest = text; ; ) {
      while (used === pieces[at]?.text.length) {
        ;[at, used] = [at + 1, 0]
        const piece = pieces[at]
        if (piece) result.push({ piece, words: '' })
      }
      const piece = pieces[at]
      if (!rest || !piece) return result
      const words = rest.slice(0, piece.text.length - used)
      rest = rest.slice(words.length)
      used += words.length
      result.push({ piece, words })
    }
  }
}

/** Marks what is new, and puts what went where it was. */
function withMarks(before: Node[], after: Node[], pieces: Piece[]): Node[] {
  const next = along(pieces)
  let left = pieces.reduce((sum, { text }) => sum + text.length, 0)
  let late: Node[] = []
  const nodes = replaceText(after, (text, isInHeading) => {
    left -= text.length
    // Between two blocks is no place for words, and a new heading is none for those of a paragraph. They wait for the
    // next one.
    const mustWait = left > 0 && (isInHeading || text === '\n')
    const now = mustWait ? [] : late
    if (!mustWait) late = []
    for (const { piece, words } of next(text)) {
      if (words) now.push(...(piece.isNew ? marked(words) : [words]))
      else {
        const { gone, from } = piece
        const end = left > 0 && piece.text.startsWith('\n') ? gone.search(/\n|$/) : gone.length
        const place = mustWait ? late : now
        place.push(...goneFrom(before, from, gone.slice(0, end), piece))
        late.push(...goneFrom(before, from + end, gone.slice(end)))
      }
    }
    return now
  })
  return outside(nodes)
}

/** Signs that say something without a word beside them. Others are not worth a look. */
const saying = '\\p{L}\\p{N}\\p{S}%?&@'
const isSaying = new RegExp(`[${saying}]`, 'u')

/** Words that went. The text after them may begin with a word or with a sign, or in another paragraph. */
function goneFrom(nodes: Node[], from: number, text: string, next?: Piece): Node[] {
  if (!isSaying.test(text)) return []
  const start = text.search(/\S/)
  const isBeforeSign = /^[.,;:!?。、)\]]/.test(next?.text ?? '')
  // Two signs in a row would look like a mistake.
  const words = isBeforeSign ? text.trim().replace(/(?<=.)[.,;:!?。、]+$/su, '') : text.trim()
  const isBeforeWord = !next || (next.isNew && /^(?:-?[\p{L}\p{N}]|\p{S})/u.test(next.text))
  const isApart = !isBeforeSign && (isBeforeWord || /\s$/.test(text))
  return [
    ...(start > 0 ? [' '] : []),
    ...struck(cut(nodes, from + start, from + start + words.length)),
    ...(isApart && hasSpaces(text) ? [' '] : []),
  ]
}

const struck = (children: Node[]): Element[] => [
  { tag: 'mark', children: [{ tag: 's', children: simple(children) }] },
]

function cut(nodes: Node[], from: number, to: number): Node[] {
  let at = 0
  return replaceText(nodes, (text) => {
    const start = at
    at += text.length
    const words = text.slice(Math.max(0, from - start), Math.max(0, to - start))
    return words ? [words] : []
  })
}

/** Words that went lead nowhere and need no weight. But 10¹² is another number without its small letters. */
function simple(nodes: Node[]): Node[] {
  const result = nodes.flatMap((node): Node[] => {
    if (typeof node === 'string') return [node]
    const children = simple(node.children)
    if (!inline.has(node.tag)) return [...children, ' ']
    const isKept = children.length > 0 && ['sub', 'sup', 'code'].includes(node.tag)
    return isKept ? [{ tag: node.tag, children }] : children
  })
  const isSpace = (node: Node) => node === ' '
  return result.slice(
    result.findIndex((node) => !isSpace(node)) >>> 0,
    result.findLastIndex((node) => !isSpace(node)) + 1,
  )
}

const isGone = (node?: Node) =>
  typeof node === 'object' &&
  node.tag === 'mark' &&
  typeof node.children[0] === 'object' &&
  node.children[0].tag === 's'

/** What went beside a link, code or a small number was no part of it. */
const outside = (nodes: Node[]): Node[] =>
  nodes.flatMap((node): Node[] => {
    if (typeof node === 'string' || node.tag === 'mark') return [node]
    const children = outside(node.children)
    if (!inline.has(node.tag) || !children.some(isGone)) return [{ ...node, children }]
    const isOwn = (child: Node) => child !== ' ' && !isGone(child)
    const [first, end] = [children.findIndex(isOwn), children.findLastIndex(isOwn) + 1]
    if (end === 0) return children
    return [
      ...children.slice(0, first),
      { ...node, children: children.slice(first, end) },
      ...children.slice(end),
    ]
  })

const hasMarks = (nodes: Node[]): boolean =>
  nodes.some((node) => typeof node === 'object' && (node.tag === 'mark' || hasMarks(node.children)))

/** The spaces around marked words and the signs before them stay without a mark, unless these say something. */
function marked(text: string): Node[] {
  const [, before = '', words = '', after = ''] = signs.exec(text) ?? []
  const mark: Element = { tag: 'mark', children: [words] }
  return [before, words && mark, after].filter((piece) => piece !== '')
}
const signs = new RegExp(`^((?:(?!-\\d)[^${saying}])*)(.*?)([\\s,;:]*)$`, 'su')
