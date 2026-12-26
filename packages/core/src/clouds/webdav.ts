import { checkArrival } from '../address.ts'
import { basic } from '../connectors/request.ts'
import { type Context, UserError } from '../context.ts'
import type { HttpOptions } from '../http.ts'
import { isWebPage } from '../online.ts'
import { FullError, SignedOutError } from './index.ts'
import { type SharedFolder, wholeFile } from './types.ts'

const wanted = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getlastmodified/></d:prop></d:propfind>`

/** The text in the first element of this name, whatever stands before the colon. */
const inside = (xml: string, name: string) =>
  new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([^<]+)<`, 'i').exec(xml)?.[1]?.trim()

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
    // The list came with the same password.
    if (status === 403 && options.method === 'PUT')
      throw new UserError('This account may not write into this folder. Choose another one.')
    if (status === 401 || status === 403)
      throw new SignedOutError('The storage did not accept the name or password.')
    if (status === 404 || status === 409)
      throw new UserError('This folder does not exist in the storage.')
    if (status === 507) throw new FullError('The storage is full. Make some room there.')
    if (status === 429)
      throw new UserError(
        'The storage takes no more requests for now. After wrong passwords, this can last an hour.',
      )
    if (status >= 500)
      throw new UserError('The storage has a problem at the moment. Flugpost tries again later.')
    throw new UserError(`The storage answered with error ${status}.`)
  }
  const storage: SharedFolder = {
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
    async write(name, text, old) {
      const answer = await ask(name, {
        method: 'PUT',
        body: text,
        timeout: wholeFile.timeout,
        headers: { 'Content-Type': 'application/json' },
      })
      if (answer.status !== 200 || !isWebPage(answer.text)) return
      // Storages say 201 or 204. This page may come from the network of a hotel, and then nothing was written.
      const now = (await storage.list()).find((file) => file.name === name)
      if (!now || (old?.version && old.version === now.version)) throw new Error('Not written')
    },
    async remove({ name }) {
      // Some accounts may write files and not delete them.
      await ask(name, { method: 'DELETE' }, [403, 404, 405])
    },
    async claim(name, text, old) {
      const version = old?.version?.replaceAll('&quot;', '"')
      // A weak tag (W/) and a date never count as the same.
      const isSame = version?.startsWith('"') && { 'If-Match': version }
      const answer = await ask(
        name,
        {
          method: 'PUT',
          body: text,
          headers: {
            'Content-Type': 'application/json',
            ...(old ? isSame : { 'If-None-Match': '*' }),
          },
        },
        // Nextcloud says 423 while another device writes the same file.
        [412, 423],
      )
      return answer.ok ? 'maybe' : 'refused'
    },
  }
  return storage
}
