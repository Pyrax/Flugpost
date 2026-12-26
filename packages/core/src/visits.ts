import type { System } from './context.ts'
import type { Statement } from './db.ts'
import { type ParsedFeed, readWith } from './feed/parse.ts'
import type { HttpResponse } from './http.ts'
import type { Reader } from './readers.ts'
import { cachedFor, type Hearing, isTold, pauseAfter } from './rhythm.ts'
import type { Found } from './storing.ts'

const minute = 60_000

export interface FeedRow extends Hearing {
  id: string
  url: string
  fetch_url: string
  site_url: string | null
  title: string
  icon_url: string | null
  etag: string | null
  last_modified: string | null
  print: string | null
  listed: string | null
  ttl: number | null
  fetched_at: number | null
  next_fetch_at: number
  last_article_at: number | null
  failures: number
  error: string | null
  mail: string | null
  hub: string | null
  hub_topic: string | null
  hub_asked_at: number | null
  hub_tries: number
}

/** What a visit leaves behind besides the articles. */
export type Answer = Pick<HttpResponse, 'status' | 'movedTo' | 'headers'>

interface Visit {
  readers: Reader[]
  times: number[]
  parsed?: ParsedFeed
  found?: Found
}

/** What a feed knows after a visit, and when the next one comes. */
export function visitStatement(
  { host, now }: System,
  feed: FeedRow,
  { status, headers, movedTo }: Answer,
  { readers, times, parsed, found }: Visit,
): Statement {
  const time = now()
  const { ttl } = parsed ?? feed
  const etag = headers.get('etag')
  const modified = headers.get('last-modified')
  const { fresh = [], changed = [] } = found ?? {}
  // Hubs differ in whether they tell about corrections too.
  const hasNews = fresh.length > 0 || (isTold(feed, time) && changed.some(({ isEdit }) => isEdit))
  const foundAt = hasNews ? time : feed.found_at
  const pause = pauseAfter({
    times,
    now: time,
    // The reader who wants this feed most often decides.
    wish: Math.min(1440, ...readers.map(({ minutes }) => Number(minutes) || 0)),
    isServer: host.kind === 'server',
    isMail: Boolean(feed.mail),
    // Some send the whole file each time although they give it a mark. That shows when it brings nothing new.
    isLight: status === 304 || (fresh.length > 0 && Boolean(etag ?? modified)),
    // A day is often only what the program of the website has set, and "nothing new" costs a website next to nothing.
    rest: Math.max(Math.min(ttl ?? 0, status === 304 ? 60 : 1440), cachedFor(headers)),
    hearing: { ...feed, found_at: foundAt },
  })
  return {
    // What the hub tells during the visit may be too new for it.
    sql: `UPDATE feeds SET failures = 0, error = NULL, rest_until = NULL, first_at = iif(fetched_at IS NULL, ?, first_at), fetched_at = ?, next_fetch_at = iif(told_at IS NOT ?, ?, ?),
      found_at = ?, etag = ?, last_modified = ?, print = ?, listed = ?, ttl = ?,
      last_article_at = ?, fetch_url = ?, title = ?, site_url = ?, description = coalesce(?, description),
      icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang) WHERE id = ?`,
    params: [
      time,
      time,
      feed.told_at,
      time + minute,
      time + pause,
      foundAt,
      etag ?? feed.etag,
      modified ?? feed.last_modified,
      // The new address may change what links in the file mean.
      movedTo ? readWith : feed.print,
      feed.listed,
      ttl ?? null,
      feed.last_article_at,
      movedTo ?? feed.fetch_url,
      parsed?.title ?? feed.title,
      parsed?.siteUrl ?? feed.site_url,
      parsed?.description ?? null,
      parsed?.iconUrl ?? null,
      parsed?.lang ?? null,
      feed.id,
    ],
  }
}

/** The same for a visit that another device has made at `readAt`. */
export function takenStatement(
  { now }: System,
  { id, last_article_at }: FeedRow,
  taken: { parsed: ParsedFeed; readAt: number; isLater: boolean; hasNews: boolean },
): Statement {
  const { parsed, isLater, hasNews } = taken
  const time = now()
  const latest = Math.max(
    last_article_at ?? 0,
    ...parsed.articles.map(({ publishedAt = 0 }) => publishedAt),
  )
  // Its clock may be ahead.
  const readAt = Math.min(taken.readAt, time)
  const later = `failures = 0, first_at = iif(fetched_at IS NULL, ?, first_at), fetched_at = ?, title = ?,
    site_url = coalesce(?, site_url), icon_url = coalesce(icon_url, ?), lang = coalesce(?, lang),`
  return {
    sql: `UPDATE feeds SET ${isLater ? later : ''} last_article_at = ?, found_at = iif(?, ?, found_at) WHERE id = ?`,
    params: [
      ...(isLater
        ? [
            time,
            readAt,
            parsed.title,
            parsed.siteUrl ?? null,
            parsed.iconUrl ?? null,
            parsed.lang ?? null,
          ]
        : []),
      latest || null,
      hasNews ? 1 : 0,
      time,
      id,
    ],
  }
}
