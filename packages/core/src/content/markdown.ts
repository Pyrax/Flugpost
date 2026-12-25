import { Marked } from 'marked'
import { type Element, isBlock, isDropped, type Node, parseContent } from './nodes.ts'
import { asWords, escapeHtml, excerpt, inLine } from './text.ts'

/** Turns the safe node tree of an article into Markdown. */
export const toMarkdown = (nodes: Node[]): string =>
  paragraphs(nodes)
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** A picture, a film or a sound that names no file. */
const isWithoutFile =
  /^<(?:(?:img|source|embed)\s*\/?>|(?:video|audio)(?![\w-])(?![^<>]*\ssrc\s*=\s*["']?https?:|[^<>]*>\s*<source\b[^<>]*https?:))/i

/** What HTML never closes. */
const neverClosed = new Set('br hr img wbr embed source'.split(' '))
/** What it may leave open. In a sentence, nobody does. */
const mayStayOpen = new Set('p li dt dd tr td th thead tbody tfoot caption option'.split(' '))

/**
 * Tells of HTML in this Markdown whether it only begins with a word. Who writes <title> or List<String> in a sentence
 * means no element. As one, the word would be missing, and often the rest of the text, because nothing ever closes it.
 */
function wordsIn(markdown: string): (html: string, isInSentence?: boolean) => boolean {
  // An example in code closes nothing outside of it. To look for the end of an endless mark would take as long.
  const ends = markdown.matchAll(
    /((?<!`)`{1,50}(?!`)|(?<!~)~{3,50}(?!~))[\s\S]*?\1|<\/([a-z][\w-]*)/gi,
  )
  const closed = new Set(Array.from(ends, ([, , name = '']) => name.toLowerCase()))
  const hasComments = markdown.includes('-->')
  return (html, isInSentence = false) => {
    const name = /^<\/?([a-z][\w-]*)/i.exec(html)?.[1]?.toLowerCase()
    // <!DOCTYPE html> and <?php are words too. Only a comment is not meant to be read.
    if (!name) return /^<[!?]/.test(html) && !(hasComments && html.startsWith('<!--'))
    if (isDropped(name) || isWithoutFile.test(html)) return true
    return !(closed.has(name) || neverClosed.has(name) || (!isInSentence && mayStayOpen.has(name)))
  }
}

/**
 * What an AI wrote, for other programs. They would take such a word for an element. Bold text between a sign and a
 * letter would show its stars there, so the sign goes outside. Code and addresses stay as they are.
 */
export function withoutElements(markdown: string): string {
  const isWord = wordsIn(markdown)
  return markdown
    .replace(boldOrCode, signsOutside)
    .replace(
      /((?<!`)`{1,50}(?!`)|(?<!~)~{3,50}(?!~))[\s\S]*?\1|<(?=[a-z/!?])(?!https?:|mailto:)/gi,
      (found, code: string | undefined, at: number) =>
        code || !isWord(markdown.slice(at), true) ? found : '&lt;',
    )
}

/**
 * Bold text that begins or ends with a sign. Between that sign and a letter, Markdown reads the stars as stars. But
 * Japanese, Chinese and Korean have no space there, so an AI often writes **「this」**は. No bold text ends with (.
 */
const strong = /^\*\*(?![\s*])((?:\\.|`[^`]*`|\*(?!\*)|[^*`\\])+?)(?<![\s\p{Ps}\p{Pi}])\*\*(?!\*)/su

const isLetter = (sign = '') => /[^\s\p{P}\p{S}]/u.test(sign)
const signsBefore = (text: string) => /^[\p{P}\p{S}]*/u.exec(text)?.[0] ?? ''
const signsBehind = (text: string) => /(?<![\p{P}\p{S}])[\p{P}\p{S}]*$/u.exec(text)?.[0] ?? ''

/** Finds the same bold text as above. The end of one must not be taken for the beginning of the next. */
const boldOrCode =
  /((?<!`)`{1,50}(?!`)|(?<!~)~{3,50}(?!~))[\s\S]*?\1|(?<!\\)\*\*(?![\s*])((?:\\.|`[^`\n]*`|\*(?!\*)|[^*`\\\n])+?)(?<![\s\p{Ps}\p{Pi}])\*\*(?!\*)/gu

function signsOutside(found: string, code: string, words: string, at: number, all: string): string {
  if (code) return found
  const start = isLetter(all[at - 1]) ? signsBefore(words) : ''
  const rest = words.slice(start.length)
  const end = isLetter(all[at + found.length]) ? signsBehind(rest) : ''
  // A link, code or an element would lose its last sign, so only the stars go.
  const isPart = /[\\`*_~=$<>[\]]/.test(start + end) || (end.includes(')') && rest.includes(']('))
  return isPart ? words : `${start}${around('**', rest.slice(0, rest.length - end.length))}${end}`
}

/**
 * A line that begins more lists and quotes in each other than anyone writes. To read them takes far longer with each
 * step down. A row of one sign up to the end of the line is a rule, however long it is.
 */
const tooDeep =
  /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))){20}[ \t]*\d*)(?=[-*+>.)])(?!([-*])(?:[ \t]*\2)*[ \t]*$)/gm

/** Markdown from an AI or a plugin takes the same safe route as article HTML. */
export function fromMarkdown(markdown: string): Node[] {
  const isWord = wordsIn(markdown)
  const reader = new Marked({
    gfm: true,
    // What is no HTML is a sentence like any other. At the beginning of a line, one goes on with a space or a colon.
    tokenizer: {
      html: (rest) => (isWord(rest, /^<\w+>[ :,.]/.test(rest)) ? undefined : false),
      tag: (rest) => (isWord(rest, true) ? undefined : false),
      emStrong(rest) {
        const [raw, text] = strong.exec(rest) ?? []
        return raw && text
          ? { type: 'strong', raw, text, tokens: this.lexer.inlineTokens(text) }
          : false
      },
    },
    // The same words inside of other HTML.
    renderer: {
      html: ({ text, block }) =>
        block
          ? text.replace(/</g, (sign, at: number) => (isWord(text.slice(at)) ? '&lt;' : sign))
          : text,
      // Between <code> and </code>, the text would pass as it is.
      text: (token) =>
        'escaped' in token && token.escaped ? token.text.replaceAll('<', '&lt;') : false,
    },
  })
  try {
    return parseContent(reader.parse(markdown.replace(tooDeep, '$1\\'), { async: false }))
  } catch {
    // A model that got stuck writes a quote in a quote in a quote, thousands of times, and the parser gives up.
    return parseContent(escapeHtml(markdown))
  }
}

/**
 * A text by AI for a file or an email, without the pictures and links that it made up. The app never shows them, but
 * other programs load a picture by themselves, and an article can ask an AI for one whose address tells a stranger what
 * else someone reads. HTML and code that runs could do the same there, so they are written the way the app reads them.
 */
export function withoutAddresses(markdown: string): string {
  // A picture without a usable address is none in the app, but a website may complete one such as //a.example/b.png.
  let isChanged = /<[a-z!/?]|!\[|```|~~~|`\s*\$?=/i.test(markdown)
  // An address that says where it leads stays as it is. To write the text anew would break its formulas.
  const hasNamedLinks = /\][(:]/.test(markdown)
  const clean = (nodes: Node[]): Node[] =>
    nodes.flatMap((node) => {
      if (typeof node === 'string') return [node]
      const { tag, children } = node
      const isLink = tag === 'a'
      const isFile = /^(img|video|audio|embed)$/.test(tag)
      isChanged ||= isFile || (isLink && hasNamedLinks)
      if (isFile) return []
      return isLink ? clean(children) : [{ ...node, children: clean(children) }]
    })
  const nodes = clean(fromMarkdown(markdown))
  return isChanged ? toMarkdown(nodes) : markdown
}

/** Whether the words in it stand apart from those beside it. */
const isApart = (node: Node): node is Element =>
  typeof node === 'object' && (isBlock(node) || /^(li|t[dhr])$/.test(node.tag))

/**
 * A text by AI for a program that opens each address by itself, see `asWords`. Marks, codes and backslashes can stand
 * inside of an address, as in b.ex**amp**le, and are gone when it is shown. So it is also read the way it is shown, and
 * where that brings one back, only the words stay.
 */
export function withoutPreviews(markdown: string): string {
  const text = asWords(withoutAddresses(markdown))
  let isHidden = false
  const clean = (nodes: Node[]): Node[] => {
    const all: Node[] = []
    let line: Node[] = []
    const end = () => {
      const shown = plain(line)
      const words = asWords(shown)
      isHidden ||= words !== shown
      if (words !== shown) line = [words]
      for (const node of line) all.push(node)
      line = []
    }
    for (const node of nodes) {
      if (isApart(node)) {
        end()
        all.push({ ...node, children: clean(node.children) })
      } else line.push(node)
    }
    end()
    return all
  }
  const nodes = clean(fromMarkdown(text))
  return isHidden ? toMarkdown(nodes) : text
}

const paragraphs = (nodes: Node[]): string => nodes.map(block).filter(Boolean).join('\n\n')

function block(node: Node): string {
  if (typeof node === 'string') return escapeText(node).trim()
  const { tag, children } = node
  switch (tag) {
    case 'h2':
    case 'h3':
    case 'h4':
      return `${'#'.repeat(Number(tag[1]))} ${oneLine(children)}`
    case 'ul':
    case 'ol':
      return list(node, 0)
    case 'blockquote':
      return prefix(mixed(children), '> ')
    case 'pre':
      return fence(plain(children))
    case 'hr':
      return '---'
    case 'table':
      return table(node)
    case 'figure':
      return paragraphs(children)
    case 'figcaption':
      return `*${line(children)}*`
    case 'video':
    case 'audio':
    case 'embed':
      return node.src
        ? `[${{ video: 'Video', audio: 'Audio', embed: 'Embedded page' }[tag]}](${address(node.src)})`
        : ''
    case 'p':
      return line(children)
    default:
      return inline(node).trim()
  }
}

/** Quotes and list items hold either text or whole paragraphs. */
const mixed = (nodes: Node[]) => (nodes.some(isBlock) ? paragraphs(nodes) : line(nodes))

const line = (nodes: Node[]) => escapeStart(words(nodes))

const words = (nodes: Node[]) =>
  joined(nodes)
    // Two spaces before the end of a line are its break.
    .replace(/[ \t]+(?!\n)/g, ' ')
    .replace(/\n /g, '\n')
    .trim()

/** A heading or a cell is one line, whatever is in it. No list can begin in there. */
const oneLine = (nodes: Node[]) => words(nodes).replace(/\s+/g, ' ')

const marks: Partial<Record<string, string>> = { strong: '**', em: '*', s: '~~', mark: '==' }

/** Spaces stay outside of the marks. */
function around(mark: string, text: string): string {
  const inner = text.trim()
  const start = text.indexOf(inner)
  return inner
    ? `${text.slice(0, start)}${mark}${inner}${mark}${text.slice(start + inner.length)}`
    : text
}

const joined = (nodes: Node[]) =>
  readable(nodes)
    .map((node, index, { [index + 1]: next }) => {
      const text = inline(node)
      // Directly behind a !, a link would be a picture.
      return typeof next === 'object' && next.tag === 'a' ? text.replace(/!$/, '\\!') : text
    })
    .join('')

/** What ends with a sign of its own in Markdown. */
const hasSigns = (node?: Node) => typeof node === 'object' && /^(a|code|img)$/.test(node.tag)

/**
 * Two marks side by side would show their stars, and so would one between a sign and a letter, as in **this:**here. So
 * the two become one, and the sign goes outside. Bold is left out where the sign belongs to a link or to code.
 */
function readable(nodes: Node[]): Node[] {
  const all: Node[] = []
  for (const node of nodes) {
    const last = all.at(-1)
    if (typeof node === 'string') {
      if (typeof last === 'string') all[all.length - 1] = last + node
      else all.push(node)
    } else if (typeof last === 'object' && marks[node.tag] && node.tag === last.tag)
      for (const child of node.children) last.children.push(child)
    // The article itself stays as it is.
    else all.push({ ...node, children: [...node.children] })
  }
  const isWord = (node: Node | undefined, at: number) =>
    !!node && !hasSigns(node) && isLetter(plain([node]).at(at))
  return all.flatMap((node, index) => {
    if (typeof node === 'string' || !marks[node.tag]) return [node]
    let { children } = node
    let [start, end] = ['', '']
    if (isWord(all[index - 1], -1)) {
      const [first, ...rest] = children
      if (hasSigns(first)) return children
      if (typeof first === 'string') {
        start = signsBefore(first)
        children = [first.slice(start.length), ...rest]
      }
    }
    if (isWord(all[index + 1], 0)) {
      const last = children.at(-1)
      if (hasSigns(last)) return [start, ...children]
      if (typeof last === 'string') {
        end = signsBehind(last)
        children = [...children.slice(0, -1), last.slice(0, last.length - end.length)]
      }
    }
    return [start, { ...node, children }, end]
  })
}

function inline(node: Node): string {
  if (typeof node === 'string') return escapeSigns(node.replace(/\s+/g, ' '))
  const { tag, children } = node
  if (tag === 'br') return '  \n'
  if (tag === 'img')
    return node.src ? `![${escapeSigns(node.alt ?? '')}](${address(node.src)})` : ''
  // Obsidian with Dataview runs code that begins with these signs.
  if (tag === 'code') return code(plain(children).replace(/^(?=\$?=)/, ' '))
  const text = joined(tag === 'mfrac' ? inLine(node) : children)
  if (!text.trim()) return text
  if (tag === 'a') return node.href ? `[${text.trim()}](${address(node.href)})` : text
  const mark = marks[tag]
  return mark ? around(mark, text) : text
}

/** More signs than stand side by side in the code, as in ``a`b``. */
const ticks = (text: string, least: number) =>
  '`'.repeat(
    (text.match(/`+/g) ?? []).reduce((most, { length }) => Math.max(most, length + 1), least),
  )

function code(text: string): string {
  const mark = ticks(text, 1)
  return mark.length > 1 ? `${mark} ${text} ${mark}` : `${mark}${text}${mark}`
}

function list(node: Element, depth: number): string {
  let number = node.start ?? 1
  return node.children
    .flatMap((item) => {
      if (typeof item === 'string') return []
      const mark = node.tag === 'ol' ? `${number}.` : '-'
      number += node.reversed ? -1 : 1
      const nested = item.children.filter(
        (child): child is Element =>
          typeof child === 'object' && (child.tag === 'ul' || child.tag === 'ol'),
      )
      const own = mixed(item.children.filter((child) => !nested.includes(child as Element)))
      const pad = '    '.repeat(depth)
      const text = `${pad}${mark} ${own.replace(/\n/g, `\n${pad}    `)}`
      return [text, ...nested.map((child) => list(child, depth + 1))]
    })
    .join('\n')
}

function table(node: Element): string {
  const rows = node.children.filter(
    (row): row is Element => typeof row === 'object' && row.tag === 'tr',
  )
  const cells = rows.map((row) =>
    row.children.flatMap((cell) => (typeof cell === 'object' ? [inCell(cell.children)] : [])),
  )
  const width = Math.max(0, ...cells.map((row) => row.length))
  if (width === 0) return ''
  // One long row and thousands of short ones, made to fill the memory with empty cells, stay as short as they are.
  const isHuge = width * cells.length > 1_000_000
  const show = (row: string[]) =>
    `| ${Array.from({ length: isHuge ? row.length : width }, (_, i) => row[i] ?? '').join(' | ')} |`
  const [head = [], ...body] = cells
  return [show(head), `|${' --- |'.repeat(width)}`, ...body.map(show)].join('\n')
}

const inCell = (nodes: Node[]) => oneLine(apart(nodes)).replace(/\|/g, '\\|')

/** Keeps the words of two paragraphs or items apart where both have to stand in one line. */
const apart = (nodes: Node[]): Node[] =>
  nodes.flatMap((node) =>
    typeof node === 'object' && (isBlock(node) || node.tag === 'li')
      ? [' ', ...apart(node.children), ' ']
      : [node],
  )

const plain = (nodes: Node[]): string =>
  nodes
    .map((node) =>
      typeof node === 'string' ? node : node.tag === 'br' ? '\n' : plain(node.children),
    )
    .join('')

function fence(text: string): string {
  const mark = ticks(text, 3)
  return `${mark}\n${text.trimEnd()}\n${mark}`
}

const prefix = (text: string, mark: string) =>
  text
    .split('\n')
    .map((part) => (part ? mark + part : mark.trimEnd()))
    .join('\n')
const address = (url: string) => (/[\s()<>]/.test(url) ? `<${url.replace(/[<>\n]/g, '')}>` : url)

/** What a text begins with, without its marks and the numbers of its sources, as a preview. */
export function firstLine(markdown: string): string {
  const lines = markdown.split('\n').flatMap((line) => {
    // Headings, tables, rules and the fences of code.
    if (/^\s*(#|\||```|([-*_]\s*){3,}$)/.test(line)) return []
    const text = line
      .replace(/\s*\[\d{1,3}(\s*[,–-]\s*\d{1,3})*\](\([^)]*\))?/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/^\s*(>\s*|[-*+]\s+|\d+[.)]\s+)+/, '')
      .replace(/[*_`]/g, '')
      .trim()
    // An AI also likes to write a heading as a line in bold.
    return text ? [{ text, isHeading: /^\s*\*\*[^*]+\*\*:?\s*$/.test(line) }] : []
  })
  return excerpt((lines.find(({ isHeading }) => !isHeading) ?? lines[0])?.text ?? '', 240)
}

/** Escapes only what would change the look, so the files stay pleasant to read. */
export const escapeText = (text: string) => escapeStart(escapeSigns(text))

/** The same for a text that does not begin a line, such as a title behind its #. */
export const escapeSigns = (text: string) =>
  text
    // An address stays one, also with a _ in it.
    .replace(
      /(https?:\/\/[^\s\\`*[\]<]+)|([\\`*_[\]]|~(?=~)|(?<=~)~)/g,
      (_, url, sign) => url ?? `\\${sign}`,
    )
    .replace(/(?<=\w)\\_(?=\w)/g, '_')
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/</g, '&lt;')

/** What would make a heading, a list or a quote of a line. A backslash only works before a sign, not before a number. */
const escapeStart = (text: string) =>
  text
    .replace(/^( *)((?:#{1,6}|[-+])(?=\s|$)|>|[-=]+ *$)/gm, '$1\\$2')
    .replace(/^( *\d+)([.)])(?=\s|$)/gm, '$1\\$2')
