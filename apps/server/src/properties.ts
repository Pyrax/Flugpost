import type { DriveEntry, DriveFile } from '@flugpost/core/drive'
import { Parser } from 'htmlparser2'

/** What a program can ask about a file or folder of the drive, see RFC 4918. */
interface Property {
  /** Whose word it is. Those of WebDAV itself have "DAV:". */
  space: string
  name: string
}

/** The answer has everything unless a program names what it wants, or only wants to know which names there are. */
export type Wish = 'all' | 'names' | Property[]

const dav = 'DAV:'

/** Reads the question of a program. Nothing stands for a text that is not XML, and an empty one asks for everything. */
export function readWish(xml: string): Wish | undefined {
  if (!xml.trim()) return 'all'
  const spaces: Record<string, string>[] = [{}]
  const path: string[] = []
  const wanted: Property[] = []
  let kind: string | undefined
  const parser = new Parser(
    {
      onopentag(tag, attributes) {
        const known = { ...spaces.at(-1) }
        for (const [attribute, value] of Object.entries(attributes)) {
          const [isSpace, prefix = ''] = /^xmlns(?::(.+))?$/.exec(attribute) ?? []
          if (isSpace) known[prefix] = value
        }
        spaces.push(known)
        const [name = '', prefix = ''] = tag.split(':').reverse()
        const space = known[prefix] ?? ''
        if (path.length === 1 && space === dav) kind ??= name
        if (path.length === 2 && path[1] === 'prop') wanted.push({ space, name })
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
  if (kind === 'prop') return wanted
  if (kind === 'propname') return 'names'
  return kind === 'allprop' ? 'all' : undefined
}

/** Some signs may not be in XML at all, not even as a number. */
const asXml = (text: string) =>
  text
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** Everything there is to say about an entry, as XML. Nothing when a file has just gone. */
async function valuesOf(entry: DriveEntry): Promise<Map<string, string> | undefined> {
  const common = [['displayname', asXml(entry.name)] as const]
  if ('list' in entry)
    return new Map([
      ['resourcetype', '<D:collection/>'],
      ...common,
      ...(entry.changedAt ? [['getlastmodified', dateOf(entry.changedAt)] as const] : []),
    ])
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
  const isOurs = ({ space, name }: Property) => space === dav && values.has(name)
  const names =
    typeof wish === 'string' ? [...values.keys()] : wish.filter(isOurs).map(({ name }) => name)
  const found = names.map((name) =>
    wish === 'names' ? `<D:${name}/>` : `<D:${name}>${values.get(name)}</D:${name}>`,
  )
  const missing =
    typeof wish === 'string'
      ? []
      : wish
          .filter((one) => !isOurs(one) && /^[\p{L}_][\p{L}\p{N}._-]*$/u.test(one.name))
          .map(({ space, name }) => `<${name} xmlns="${asXml(space)}"/>`)
  const parts = part(found, '200 OK') + part(missing, '404 Not Found')
  return `<D:response><D:href>${asXml(href)}</D:href>${parts || part([''], '200 OK')}</D:response>`
}
