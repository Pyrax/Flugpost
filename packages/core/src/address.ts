import { z } from 'zod'
import { isAtHome } from './http.ts'

/** People leave out the beginning of an address. Services at home rarely have a certificate. */
export const complete = (address: string) =>
  /^[a-z]+:\/\//i.test(address)
    ? address
    : `${isAtHome(`http://${address}`) ? 'http' : 'https'}://${address}`

/** The address of a service, as a person types it. */
export const webAddress = z
  .string()
  .trim()
  .min(1, 'Enter an address, such as https://example.com.')
  .transform(complete)
  .pipe(z.url({ protocol: /^https?$/, error: 'This is not a web address.' }))
