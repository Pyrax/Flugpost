import { isAtHome, ShutOutError } from '../http.ts'
import { sourceOf } from './sources.ts'

const day = 86_400_000

const notHere = 'The website cannot find this feed.'
const noFeed = 'This feed no longer exists at its address.'
/** Also what every website looks like to someone who is offline. */
export const noWebsite = 'The website could not be found.'
export const noAnswer = 'The website could not be reached.'
export const shutOut =
  'This website lets no page in a browser read it. Open Flugpost on your phone or computer, and its articles come from there within a few minutes. Both have to sync with the same storage.'
export const notSent =
  'This website lets no page in a browser read it, and Flugpost on your phone or computer has not sent its articles. Update Flugpost there, and open it again.'
export const tooFast = 'The website asked us to slow down.'

/** Why a feed did not load, from the status of the answer. */
export const statusText = (status: number) =>
  status === 404
    ? notHere
    : status === 410
      ? noFeed
      : status === 401 || status === 403
        ? 'The website refuses access to this feed.'
        : status === 429
          ? tooFast
          : `The website answered with error ${status}.`

export function explain(error: unknown): string {
  if (error instanceof ShutOutError) return shutOut
  const { cause } = Object(error) as { cause?: { code?: string } }
  const message = [error instanceof Error ? error.message : String(error), cause?.code]
    .filter(Boolean)
    .join(' ')
  if (/Unrecognized feed format|DetectError|Malformed/i.test(message))
    return 'There is no feed at this address any more.'
  if (/abort|timeout|timed out/i.test(message)) return 'The website took too long to answer.'
  if (/ENOTFOUND/.test(message)) return noWebsite
  if (/fetch failed|network|ECONN|EAI_AGAIN|error sending request/i.test(message)) return noAnswer
  // The connection ended in the middle of the answer, as Node and the apps say it.
  if (/^terminated|response body/.test(message)) return noAnswer
  return message.slice(0, 200)
}

/** Whether a feed that did not load is gone for good, as far as one can tell. `newest` is when any feed last loaded. */
export function isGone(
  feed: {
    url: string
    error: string | null
    failures: number
    fetchedAt: number | null
    addedAt: number
  },
  newest: number,
): boolean {
  const { url, error, failures, fetchedAt, addedAt } = feed
  // At home, a computer is often just switched off, or the person is somewhere else. A mailbox only has a new password.
  if (error === null || isAtHome(url) || url.startsWith('mail:')) return false
  const source = sourceOf(url)
  if (source?.gone) return true
  // More than half a day, unless someone tries again by hand.
  const isLong = failures > 5
  if (error === notHere || error === noFeed || error === noWebsite)
    // One that has worked before gets more time. So does a service, because YouTube says 404 for hours at times.
    return isLong || (fetchedAt === null && !source)
  return isLong && newest - (fetchedAt ?? addedAt) > 30 * day
}
