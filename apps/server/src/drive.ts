import { forUser, type System } from '@flugpost/core'
import { readSession, type Session } from '@flugpost/core/accounts'
import { breathe } from '@flugpost/core/breathe'
import {
  type DriveEntry,
  type DriveFile,
  type DriveFolder,
  findIn,
  isFolder,
  openDrive,
} from '@flugpost/core/drive'
import { type Context, Hono } from 'hono'
import { sizeLimit } from './limit.ts'
import { contentType, dateOf, describe, etagOf, readWish } from './properties.ts'

/** Where the drive is on this server. The settings show the whole address. */
const drivePath = '/dav'

/**
 * WebDAV without locks, which also tells macOS that nobody can write here. File managers of Linux, macOS and Windows open
 * such an address like a drive, and need nothing else for it.
 */
const abilities = {
  DAV: '1',
  'MS-Author-Via': 'DAV',
  Allow: 'OPTIONS, GET, HEAD, PROPFIND',
  'Content-Length': '0',
}

/** Whether the part of Windows that opens network drives asks. */
export const isWindowsDrive = (agent: string | null | undefined) => /^DavClnt/.test(agent ?? '')

/** On Cloudflare, nobody checks what an administrator enters as the address of the server. */
const pathIn = (url = '') =>
  /^https?:/.test(url) && URL.canParse(url) ? new URL(url).pathname.replace(/\/+$/, '') : ''

/** The articles of a person as a network drive that can only be read. The password is a key from the settings. */
export function createDrive(system: System) {
  // A proxy in front of this server may take a part of the address away.
  const place = pathIn(system.host.url)
  const app = new Hono()

  // Windows first asks at `/` whether this is a drive, whatever address somebody has entered. Nextcloud leads it on in the same way.
  app.all('/', (c, next) =>
    isWindowsDrive(c.req.header('user-agent'))
      ? Promise.resolve(c.redirect(`${place}${drivePath}/`))
      : next(),
  )

  const answer = (c: Context) =>
    enter(c, system, async (drive) => {
      const { method } = c.req
      if (method === 'OPTIONS') return c.body(null, 200, abilities)
      if (!['GET', 'HEAD', 'PROPFIND'].includes(method))
        return c.text('This drive can only be read.', 403)
      const path = pathOf(c)
      const entry = path && (await findIn(drive, path))
      if (!entry) return c.text('There is nothing at this address.', 404)
      if (method === 'PROPFIND')
        return list(c, [`${place}${drivePath}`, ...path.map(encodeURIComponent)].join('/'), entry)
      return isFolder(entry)
        ? c.text('This is a network drive. Open its address in the file manager of your computer.')
        : send(c, entry)
    })
  const places = [drivePath, `${drivePath}/*`]
  // Programs only name what they want to know.
  app.on('PROPFIND', places, sizeLimit(10_000), answer)
  for (const path of places) app.all(path, answer)
  return app
}

/** The names of the folders and maybe the file, or nothing for an address that is not in order. */
function pathOf(c: Context): string[] | undefined {
  try {
    const path = new URL(c.req.url).pathname.slice(drivePath.length)
    return path.split('/').filter(Boolean).map(decodeURIComponent)
  } catch {
    return undefined
  }
}

async function enter(
  c: Context,
  system: System,
  answer: (drive: DriveFolder) => Response | Promise<Response>,
): Promise<Response> {
  const session = await sessionOf(c, system)
  if (!session)
    return c.text('Use a key from the settings of Flugpost as the password.', 401, {
      'WWW-Authenticate': 'Basic realm="Flugpost", charset="UTF-8"',
    })
  const { userId, role, id } = session
  return answer(await openDrive({ ...forUser(system, userId, role, id), isForOthers: true }))
}

/**
 * File managers send a name and a password with everything. The key alone tells who it is, so any name will do, also one
 * with a colon. No key has one.
 */
async function sessionOf(c: Context, system: System): Promise<Session | undefined> {
  const sent = /^Basic\s+([\w+/=-]+)$/i.exec(c.req.header('authorization') ?? '')?.[1]
  const key = sent && Buffer.from(sent, 'base64').toString().replace(/^.*:/s, '').trim()
  const session = key ? await readSession(system, key) : undefined
  // Neither a browser nor an invitation gets in, and the password of an account never lies around on a disk.
  return session?.kind === 'device' ? session : undefined
}

/** Tells about an entry and, for a folder, about everything right in it. */
async function list(c: Context, href: string, entry: DriveEntry): Promise<Response> {
  const depth = c.req.header('depth')
  if (depth !== '0' && depth !== '1')
    return xml(c, '<D:error xmlns:D="DAV:"><D:propfind-finite-depth/></D:error>', 403)
  const wish = readWish(await c.req.text())
  if (!wish) return c.text('This is not a question that WebDAV knows.', 400)
  const place = isFolder(entry) ? `${href.replace(/\/$/, '')}/` : href
  const parts = [await describe(place, entry, wish)]
  if (!parts[0]) return c.text('There is nothing at this address.', 404)
  for (const one of isFolder(entry) && depth === '1' ? await entry.list() : []) {
    parts.push(
      await describe(
        `${place}${encodeURIComponent(one.name)}${isFolder(one) ? '/' : ''}`,
        one,
        wish,
      ),
    )
    // The first look into a folder writes each file once, to know how long it is.
    await breathe()
  }
  return xml(c, `<D:multistatus xmlns:D="DAV:">${parts.join('')}</D:multistatus>`, 207)
}

const xml = (c: Context, text: string, status: 207 | 403) =>
  c.body(`<?xml version="1.0" encoding="utf-8"?>\n${text}`, status, {
    'Content-Type': 'application/xml; charset=utf-8',
    'Cache-Control': 'no-store',
  })

async function send(c: Context, file: DriveFile): Promise<Response> {
  const opened = c.req.method === 'GET' ? await file.read() : undefined
  const found = opened ?? (c.req.method === 'HEAD' ? await file.measure() : undefined)
  if (!found) return c.text('There is nothing at this address.', 404)
  const etag = etagOf(found)
  const headers = {
    ETag: etag,
    'Last-Modified': dateOf(file.changedAt),
    'Accept-Ranges': 'bytes',
    // A compressed answer would not say how long the file is.
    'Cache-Control': 'private, no-cache, no-transform',
  }
  const known = c.req.header('if-none-match')?.split(',')
  if (known?.some((one) => [etag, `W/${etag}`, '*'].includes(one.trim())))
    return c.body(null, 304, headers)
  const { size } = found
  const wanted = [undefined, etag].includes(c.req.header('if-range'))
    ? rangeOf(c.req.header('range'), size)
    : undefined
  if (wanted === 'none')
    return c.body(null, 416, { ...headers, 'Content-Range': `bytes */${size}` })
  const [from, until] = wanted ?? [0, size]
  const all = {
    ...headers,
    'Content-Type': contentType,
    'Content-Length': String(until - from),
    ...(wanted && { 'Content-Range': `bytes ${from}-${until - 1}/${size}` }),
  }
  const status = wanted ? 206 : 200
  return opened
    ? c.body(opened.content.subarray(from, until), status, all)
    : c.body(null, status, all)
}

/** The part of a file that a program wants when it jumps to a place in it. Several parts at once get the whole file. */
function rangeOf(header: string | undefined, size: number): [number, number] | 'none' | undefined {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '') ?? []
  if (first === undefined || last === undefined || (!first && !last)) return undefined
  const from = first ? Number(first) : Math.max(0, size - Number(last))
  const until = first && last ? Math.min(size, Number(last) + 1) : size
  if (first && last && Number(last) < from) return undefined
  return from < size && until > from ? [from, until] : 'none'
}
