import { type DriveEntry, type DriveFile, isFolder } from '@flugpost/core/drive'
import { Parser } from 'htmlparser2'

/** What a program can ask about a file or folder of the drive, see RFC 4918. */
interface Property {
  /** The name of one that belongs to WebDAV itself. */
  name?: string
  /** How an answer says that there is no such thing. */
  missing: string
}

/** The answer has everything unless a program names what it wants, or only wants to know which names there are. */
export type Wish = 'all' | 'names' | Property[]

const dav = 'DAV:'
/** Every file of a folder repeats the question, and there can be thousands. No program needs a tenth of this. */
const longest = 5_000

/**
 * Reads the question of a program. Nothing stands for a text that is not XML or far too long, and an empty one asks for
 * everything.
 */
export function readWish(xml: string): Wish | undefined {
  if (!xml.trim()) return 'all'
  // Each tag knows the prefixes of those around it.
  const spaces: Record<string, string>[] = [Object.create(null)]
  const path: string[] = []
  // Whoever asks for something twice gets it once.
  const wanted = new Map<string, Property>()
  let length = 0
  let kind: string | undefined
  const parser = new Parser(
    {
      onopentag(tag, attributes) {
        const known: Record<string, string> = Object.create(spaces.at(-1) ?? null)
        for (const [attribute, value] of Object.entries(attributes)) {
          const [isSpace, prefix = ''] = /^xmlns(?::(.+))?$/.exec(attribute) ?? []
          if (isSpace) known[prefix] = value
        }
        spaces.push(known)
        const [name = '', prefix = ''] = tag.split(':').reverse()
        const space = known[prefix] ?? ''
        if (path.length === 1 && space === dav) kind ??= name
        if (path.length === 2 && path[1] === 'prop' && isName.test(name) && length <= longest) {
          const missing = `<${name} xmlns="${asXml(space)}"/>`
          if (!wanted.has(missing)) length += missing.length
          wanted.set(missing, { name: space === dav ? name : undefined, missing })
        }
        path.push(name)
      },
      onclosetag() {
        spaces.pop()
        path.pop()
      },
    },
    { xmlMode: true },
  )
  parser.end(xml)
  if (length > longest) return undefined
  if (kind === 'prop') return [...wanted.values()]
  if (kind === 'propname') return 'names'
  return kind === 'allprop' ? 'all' : undefined
}

const isName = /^[\p{L}_][\p{L}\p{N}._-]*$/u

/** Some signs may not be in XML at all, not even as a number. */
const asXml = (text: string) =>
  text
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** Everything there is to say about an entry, as XML. Nothing when a file has just gone. */
async function valuesOf(entry: DriveEntry): Promise<Map<string, string> | undefined> {
  const common = [['displayname', asXml(entry.name)] as const]
  if (isFolder(entry)) {
    const changedAt = await entry.changedAt()
    return new Map([
      ['resourcetype', '<D:collection/>'],
      ...common,
      ...(changedAt ? [['getlastmodified', dateOf(changedAt)] as const] : []),
    ])
  }
  const measure = await entry.measure()
  return (
    measure &&
    new Map([
      ['resourcetype', ''],
      ...common,
      ['getcontentlength', String(measure.size)],
      ['getcontenttype', contentType],
      ['getlastmodified', dateOf(entry.changedAt)],
      ['creationdate', new Date(entry.createdAt).toISOString()],
      ['getetag', etagOf(measure)],
    ])
  )
}

export const contentType = 'text/markdown; charset=utf-8'
export const dateOf = (time: number) => new Date(time).toUTCString()
export const etagOf = ({ tag }: NonNullable<Awaited<ReturnType<DriveFile['measure']>>>) =>
  `"${tag}"`

const part = (properties: string[], status: string) =>
  properties.length > 0
    ? `<D:propstat><D:prop>${properties.join('')}</D:prop><D:status>HTTP/1.1 ${status}</D:status></D:propstat>`
    : ''

/** One file or folder in the answer. What it does not have is named too, so that nobody waits for it. */
export async function describe(href: string, entry: DriveEntry, wish: Wish): Promise<string> {
  const values = await valuesOf(entry)
  if (!values) return ''
  const asked: Property[] =
    typeof wish === 'string' ? [...values.keys()].map((name) => ({ name, missing: '' })) : wish
  const found: string[] = []
  const others: string[] = []
  for (const { name = '', missing } of asked) {
    const value = values.get(name)
    if (value === undefined) others.push(missing)
    else found.push(wish === 'names' ? `<D:${name}/>` : `<D:${name}>${value}</D:${name}>`)
  }
  const parts = part(found, '200 OK') + part(others, '404 Not Found')
  return `<D:response><D:href>${asXml(href)}</D:href>${parts || part([''], '200 OK')}</D:response>`
}
