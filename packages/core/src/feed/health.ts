import { isAtHome } from '../http.ts'
import { sourceOf } from './sources.ts'

const day = 86_400_000

const noFeed = 'This feed no longer exists at its address.'
/** Also what every website looks like to someone who is offline. */
export const noWebsite = 'The website could not be found.'
export const noAnswer = 'The website could not be reached.'

/** Why a feed did not load, from the status of the answer. */
export const statusText = (status: number) =>
  status === 404 || status === 410
    ? noFeed
    : status === 401 || status === 403
      ? 'The website refuses access to this feed.'
      : status === 429
        ? 'The website asked us to slow down.'
        : `The website answered with error ${status}.`

export function explain(error: unknown): string {
  const { cause } = Object(error) as { cause?: { code?: string } }
  const message = [error instanceof Error ? error.message : String(error), cause?.code]
    .filter(Boolean)
    .join(' ')
  if (/Unrecognized feed format|DetectError|Malformed/i.test(message))
    return 'The address no longer returns a feed.'
  if (/abort|timeout|timed out/i.test(message)) return 'The website took too long to answer.'
  if (/ENOTFOUND/.test(message)) return noWebsite
  if (/fetch failed|network|ECONN|EAI_AGAIN|error sending request/i.test(message)) return noAnswer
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
  // At home, a computer is often just switched off, or the person is somewhere else.
  if (error === null || isAtHome(url)) return false
  if (sourceOf(url)?.gone) return true
  // Websites make mistakes, so one that has worked before gets a few more tries.
  if (error === noFeed || error === noWebsite) return fetchedAt === null || failures > 2
  return failures > 4 && newest - (fetchedAt ?? addedAt) > 30 * day
}
