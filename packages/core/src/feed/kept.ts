import type { Http, HttpResponse } from '../http.ts'
import type { FeedCandidate } from './discover.ts'

interface Kept {
  at: number
  page: HttpResponse
  feed: FeedCandidate
}

/**
 * Feeds that were found a moment ago. A feed is found first, then followed and then visited, and without this each of
 * the three would load it again. They are few, because a phone has little room.
 */
const all = new WeakMap<Http, Map<string, Kept>>()
const most = 8
const minute = 60_000

export function keep(http: Http, url: string, page: HttpResponse, feed: FeedCandidate) {
  const kept = all.get(http) ?? new Map<string, Kept>()
  all.set(http, kept)
  kept.delete(url)
  kept.set(url, { at: Date.now(), page, feed })
  const [oldest] = kept.keys()
  if (kept.size > most && oldest) kept.delete(oldest)
  return feed
}

export function keptFeed(http: Http, url: string): FeedCandidate | undefined {
  const kept = all.get(http)?.get(url)
  return kept && Date.now() - kept.at < minute ? kept.feed : undefined
}

/** For the first visit. After that, all of them can go. */
export function takePage(http: Http, url: string): HttpResponse | undefined {
  const page = keptFeed(http, url) && all.get(http)?.get(url)?.page
  if (page) all.delete(http)
  return page
}
