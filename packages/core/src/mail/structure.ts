import { lettersOf, type Token } from './wire.ts'
import { bytesOf, decode, inLine, readHeader } from './words.ts'

/** A part of an email. Many emails say the same twice, as plain text and with a design, and carry files along. */
export interface Part {
  /** Its place, such as 1.2. */
  path: string
  /** Such as text/html. */
  type: string
  children: Part[]
  charset: string
  /** Lines of plain text that were broken on the way and belong together again. */
  isFlowed: boolean
  /** The space at the end of such a line is not part of the text. */
  isGlued: boolean
  encoding: string
  size: number
  isFile: boolean
  /** The name by which a design shows it at some place, or nothing. */
  id: string
  /** A picture that a design can name. */
  isNamed: boolean
  /** The text and its signature are packed into each other, but nothing is secret. */
  isSigned: boolean
  fileName: string
  /** For the first text of an email that is inside of another one. */
  subject?: string
}

const listOf = (token: Token | undefined): Token[] => (Array.isArray(token) ? token : [])

/** Reads what the server says about the parts, so that only the text has to be loaded and no file. */
export function readStructure(token: Token | undefined, path = ''): Part | undefined {
  if (!Array.isArray(token) || token.length === 0) return undefined
  if (Array.isArray(token[0])) {
    const end = token.findIndex((entry) => !Array.isArray(entry))
    const inside = end < 0 ? token : token.slice(0, end)
    return {
      ...nothing,
      path,
      type: `multipart/${readHeader(token[end]).toLowerCase()}`,
      children: inside.flatMap(
        (entry, index) => readStructure(entry, `${path ? `${path}.` : ''}${index + 1}`) ?? [],
      ),
    }
  }
  const [kind, subtype, parameters, id, , encoding, size] = token
  const type = `${readHeader(kind)}/${readHeader(subtype)}`.toLowerCase()
  const facts = pairsOf(parameters)
  if (type === 'message/rfc822') return readInner(token, path || '1')
  // Behind the size stand things that depend on the type. How a part is shown is a list of a word and a list.
  const shown = token.slice(7).find((entry) => Array.isArray(entry) && isWay(entry[0]))
  const [way, more] = listOf(shown)
  const fileName = inLine(pairsOf(more).get('filename') ?? facts.get('name') ?? '')
  const isText = type === 'text/plain' || type === 'text/html'
  return {
    path: path || '1',
    type,
    children: [],
    charset: facts.get('charset') ?? '',
    isFlowed: facts.get('format')?.toLowerCase() === 'flowed',
    isGlued: facts.get('delsp')?.toLowerCase() === 'yes',
    encoding: readHeader(encoding),
    size: Number(readHeader(size)) || 0,
    isFile: !isText || readHeader(way).toLowerCase() === 'attachment',
    id: readHeader(id).replace(/^\s*<|>\s*$/g, ''),
    isNamed: type.startsWith('image/') && id !== null,
    isSigned: facts.get('smime-type')?.toLowerCase() === 'signed-data',
    fileName,
  }
}

/** A whole email, such as one in the digest of a mailing list or one that was forwarded as a file. */
function readInner(token: Token[], path: string): Part {
  const [envelope, body] = token.slice(7)
  const isSplit = Array.isArray(listOf(body)[0])
  const inner = readStructure(body, isSplit ? path : `${path}.1`)
  return {
    ...nothing,
    path,
    type: 'message/rfc822',
    children: inner ? [inner] : [],
    fileName: inLine(readHeader(listOf(envelope)[1])),
  }
}

const nothing = {
  charset: '',
  isFlowed: false,
  isGlued: false,
  encoding: '',
  size: 0,
  isFile: false,
  id: '',
  isNamed: false,
  isSigned: false,
  fileName: '',
}

const isWay = (token: Token | undefined) =>
  typeof token === 'string' && /^(inline|attachment)$/i.test(token)

/** ("CHARSET" "utf-8" "FORMAT" "flowed"). Long names of files come in parts: filename*0*, filename*1. */
function pairsOf(token: Token | undefined): Map<string, string> {
  const pairs = new Map<string, string>()
  const parts = new Map<string, string>()
  const list = listOf(token)
  for (let at = 0; at + 1 < list.length; at += 2) {
    const [name = '', ...mark] = readHeader(list[at]).toLowerCase().split('*')
    const value = list[at + 1]
    if (mark.length === 0) {
      pairs.set(name, readHeader(value))
      continue
    }
    const text = value instanceof Uint8Array ? lettersOf(value) : String(value ?? '')
    // Only where another star follows, %C3 stands for something else.
    const part = mark.at(-1) ? text.replaceAll('%', '%25') : text
    parts.set(name, `${parts.get(name) ?? ''}${part}`)
  }
  for (const [name, text] of parts) pairs.set(name, unescaped(text))
  return pairs
}

/** utf-8''Rechnung%20M%C3%A4rz.pdf, put together from all parts, because a letter can begin in one and end in the next. */
function unescaped(value: string): string {
  const [start, charset] = /^([\w-]*)'[\w-]*'/.exec(value) ?? ['']
  const letters = withoutCodes(value.slice(start.length))
  return charset ? decode(bytesOf(letters), charset) : readHeader(letters)
}

/** One letter for each code such as %C3, see `lettersOf`. */
export const withoutCodes = (text: string) =>
  text.replace(/%([0-9a-f]{2})/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)))

export interface Contents {
  texts: Part[]
  files: string[]
  /** Only the program with the key of the person can open it. */
  isLocked: boolean
  /** Flugpost cannot take the text out of its signature. */
  isSigned: boolean
}

/** The parts to read: the version with a design where there is one, and otherwise the plain text. */
export function contentsOf(part: Part | undefined): Contents {
  const empty: Contents = { texts: [], files: [], isLocked: false, isSigned: false }
  if (!part) return empty
  const { type, children, isFile, fileName } = part
  if (type === 'multipart/encrypted' || /pkcs7-mime$/.test(type))
    return { ...empty, isLocked: !part.isSigned, isSigned: part.isSigned }
  if (type === 'message/rfc822') {
    const inner = contentsOf(children[0])
    const [first, ...others] = inner.texts
    if (!first) return { ...inner, files: [fileName, ...inner.files].filter(Boolean) }
    return { ...inner, texts: [{ ...first, subject: first.subject ?? fileName }, ...others] }
  }
  if (!type.startsWith('multipart/')) {
    if (isFile) return { ...empty, files: fileName ? [fileName] : [] }
    return type.startsWith('text/') ? { ...empty, texts: [part] } : empty
  }
  // Many programs give an id to every picture. But only next to its design it is a part of that.
  const isPlaced = (child: Part) => type === 'multipart/related' && child.isNamed
  const all = children.filter((child) => !isPlaced(child)).map(contentsOf)
  if (type === 'multipart/alternative') {
    const isDesigned = ({ texts }: Contents) => texts.some((text) => text.type === 'text/html')
    return all.find(isDesigned) ?? all.find(({ texts }) => texts.length > 0) ?? all[0] ?? empty
  }
  // The second part is only the signature.
  if (type === 'multipart/signed') return all[0] ?? empty
  return {
    texts: all.flatMap(({ texts }) => texts),
    files: all.flatMap(({ files }) => files),
    isLocked: all.some(({ isLocked }) => isLocked),
    isSigned: all.some(({ isSigned }) => isSigned),
  }
}

/** What a design can show at some place, wherever in the email it lies. */
export const namedIn = (part: Part): Part[] => [
  ...(part.isFile && part.id ? [part] : []),
  ...part.children.flatMap(namedIn),
]
