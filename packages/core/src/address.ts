import { z } from 'zod'
import { type Http, isAtHome } from './http.ts'

/** People leave out the beginning of an address. Services at home rarely have a certificate. */
export const complete = (address: string) =>
  /^[a-z]+:\/\//i.test(address)
    ? address
    : `${isAtHome(`http://${address}`) ? 'http' : 'https'}://${address}`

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
  return arrived && new URL(arrived.url).origin === new URL(secure).origin ? secure : address
}

/** The address of a service, as a person types it. */
export const webAddress = z
  .string()
  .trim()
  .min(1, 'Enter an address, such as https://example.com.')
  .transform(complete)
  .pipe(z.url({ protocol: /^https?$/, error: 'This is not a web address.' }))
