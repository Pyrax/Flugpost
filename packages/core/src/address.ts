import { z } from 'zod'
import { UserError } from './context.ts'
import { type Http, type HttpResponse, isAtHome } from './http.ts'

/** People leave out the beginning of an address. Services at home rarely have a certificate. */
export const complete = (address: string) =>
  /^[a-z]+:\/\//i.test(address)
    ? address
    : `${isAtHome(`http://${address}`) ? 'http' : 'https'}://${address}`

/** A key or a password as someone pastes it. Some pages and keyboards put spaces and signs around it that nobody sees. */
export const pasted = (text: string) => text.replace(/^[\s\p{Cf}]+|[\s\p{Cf}]+$/gu, '')

/**
 * Everything goes to the address that was typed, each time. So it has to be the real one: another host never gets the
 * password, and what goes to http first can be read by others on the way.
 */
export function checkArrival(typed: string, { url, status, turnedToGet }: HttpResponse): void {
  const [from, to] = [new URL(typed), new URL(url)]
  const isSafer = from.protocol === 'http:' && to.protocol === 'https:'
  if (!turnedToGet && !isSafer && !(status === 401 && from.host !== to.host)) return
  // Mostly only the beginning is another one, and that is what someone has to type.
  const isSamePlace = to.pathname.startsWith(from.pathname.replace(/\/+$/, ''))
  throw new UserError(
    `${from.host} leads to another address: ${isSamePlace ? to.origin : url}. Enter that one.`,
  )
}

/**
 * Someone typed http, but the website sends everyone on to https. Then a password must not go to the first one, where
 * others can read it on the way.
 */
export async function safest(http: Http, address: string): Promise<string> {
  if (!/^http:/i.test(address)) return address
  const secure = address.replace(/^http/i, 'https')
  const arrived = await http(address, { own: true, onlyStart: true, maxBytes: 1000 }).catch(
    () => undefined,
  )
  if (!arrived) return address
  if (new URL(arrived.url).origin === new URL(secure).origin) return secure
  checkArrival(address, arrived)
  return address
}

/**
 * The address of a service, as a person types it. The marks tell the build that it can leave this out, and zod with it,
 * where only `complete` is used, such as at the start of the web app.
 */
export const webAddress = /* @__PURE__ */ z
  .string()
  .trim()
  .min(1, 'Enter an address, such as https://example.com.')
  .transform(complete)
  .pipe(/* @__PURE__ */ z.url({ protocol: /^https?$/, error: 'This is not a web address.' }))
