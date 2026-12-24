import { basic } from '../connectors/request.ts'
import { type Context, UserError } from '../context.ts'
import type { HttpOptions, HttpResponse } from '../http.ts'
import { SignedOutError } from './index.ts'
import { type SharedFolder, wholeFile } from './types.ts'

const wanted = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/></d:prop></d:propfind>`

/** The text in the first element of this name, whatever stands before the colon. */
const inside = (xml: string, name: string) =>
  new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([^<]+)<`, 'i').exec(xml)?.[1]?.trim()

/**
 * Everything goes to the address that was typed, each time. So it has to be the real one: another host never gets the
 * password, and what goes to http first can be read by others on the way.
 */
export function checkArrival(typed: string, { url, status, turnedToGet }: HttpResponse): void {
  const [from, to] = [new URL(typed), new URL(url)]
  const isSafer = from.protocol === 'http:' && to.protocol === 'https:'
  // The phone writes a host with an umlaut in two ways.
  const isElsewhere = from.host !== to.host && !/[^ -~]|xn--/.test(from.host + to.host)
  if (!turnedToGet && !isSafer && !(status === 401 && isElsewhere)) return
  // Mostly only the beginning is another one, and that is what someone has to type.
  const isSamePlace = to.pathname.startsWith(from.pathname.replace(/\/+$/, ''))
  throw new UserError(
    `${from.host} leads to another address: ${isSamePlace ? to.origin : url}. Enter that one.`,
  )
}

/** Nextcloud, many other storages and hard drives at home. */
export function webdavFolder(
  { http }: Context,
  { url, user, password }: { url: string; user: string; password: string },
): SharedFolder {
  const folder = url.replace(/\/+$/, '')
  const ask = async (path: string, options: HttpOptions, expected: number[] = []) => {
    const response = await http(`${folder}/${path}`, {
      ...options,
      own: true,
      headers: { ...options.headers, ...basic(user, password) },
    })
    checkArrival(folder, response)
    const { status } = response
    if (response.ok || expected.includes(status)) return response
    if (status === 401 || status === 403)
      throw new SignedOutError('The storage did not accept the name or password.')
    if (status === 404 || status === 409)
      throw new UserError('This folder does not exist in the storage.')
    if (status === 507) throw new UserError('The storage is full. Make some room there.')
    throw new UserError(`The storage answered with error ${status}.`)
  }
  return {
    async list() {
      const answer = await ask(
        '',
        {
          method: 'PROPFIND',
          headers: { Depth: '1', 'Content-Type': 'application/xml' },
          body: wanted,
        },
        [405, 501],
      )
      // A website that shows its own page here looks like a success.
      if (answer.status !== 207)
        throw new UserError('There is no WebDAV storage at this address. Check the address.')
      return answer.text
        .split(/<(?:[\w.-]+:)?response[\s>]/i)
        .slice(1)
        .flatMap((part) => {
          const name = inside(part, 'href')?.split('/').at(-1)
          const version = inside(part, 'getetag') ?? inside(part, 'getlastmodified')
          return name ? [{ id: name, name, version }] : []
        })
    },
    async read({ name }) {
      const answer = await ask(name, wholeFile, [404])
      return answer.ok ? answer.text : undefined
    },
    async write(name, text) {
      await ask(name, {
        method: 'PUT',
        body: text,
        timeout: wholeFile.timeout,
        headers: { 'Content-Type': 'application/json' },
      })
    },
  }
}
