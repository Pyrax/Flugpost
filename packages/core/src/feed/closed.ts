import { UserError } from '../context.ts'
import { catalog } from './catalog.ts'
import type { FeedCandidate } from './discover.ts'
import { hostOf } from './parse.ts'

/** What most websites call their feeds. Whether it really is one, the phone or computer of the person finds out. */
const isLikeFeed = (url: string) => {
  const { hostname, pathname, search } = new URL(url)
  return (
    /^(feeds?|rss)\./.test(hostname) ||
    /(^|[/._~=-])(feeds?|rss\d?|atom|rdf)([/._?&=-]|$)|\.(xml|rss|atom|rdf)$/i.test(
      pathname.replace(/\/$/, '') + search,
    )
  )
}

const known = (url: string) => catalog.find((feed) => feed.url === url)

/** A feed that a page in a browser may not read. It can be followed all the same, for the other devices to read. */
export const closedFeed = (url: string): FeedCandidate => ({
  url,
  title: known(url)?.title ?? hostOf(url),
  description: known(url)?.about,
  isClosed: true,
})

/** What there is to follow at an address that a page in a browser may not read. */
export function closedFeeds(url: string): FeedCandidate[] {
  if (known(url) || isLikeFeed(url)) return [closedFeed(url)]
  throw new UserError(
    `${hostOf(url)} does not let a page in a browser look for its feed. Enter the address of the feed itself, or add the website on your phone or computer.`,
  )
}
