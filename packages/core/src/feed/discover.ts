import { Parser } from 'htmlparser2'
import { safeUrl } from '../content/nodes.ts'
import { UserError } from '../context.ts'
import { type Http, type HttpResponse, isAtHome, ShutOutError, wantsFeed } from '../http.ts'
import { articlesPerDay } from './amount.ts'
import { catalog } from './catalog.ts'
import { isChallenge, KeptOutError } from './challenge.ts'
import { closedFeed, closedFeeds } from './closed.ts'
import { everyday } from './everyday.ts'
import { keep, keptFeed } from './kept.ts'
import { isPage, pageMark, parsePage, readFeed, siteOf } from './page.ts'
import { hostOf, type ParsedFeed, parseFeed } from './parse.ts'
import type { FeedSource } from './sources/types.ts'
import { addressAt, addressInside, sourceOf } from './sources.ts'

export interface FeedCandidate {
  url: string
  title: string
  description?: string
  siteUrl?: string
  /** This website has no feed. Flugpost would read the list of articles on the page itself. */
  isPage?: boolean
  /** Only an app or a server can read it, and not this page in a browser. */
  isClosed?: boolean
  /** How many articles it holds right now. Unknown for the results of a search. */
  articles?: number
  /** About how many it sends each day, when that is a lot. */
  perDay?: number
  latest?: { title: string; publishedAt?: number }[]
}

const feedTypes = /^application\/(rss\+xml|atom\+xml|feed\+json|json|rdf\+xml|xml)|^text\/xml/i
const guesses = [
  '/feed',
  '/rss',
  '/rss.xml',
  '/feed.xml',
  '/atom.xml',
  '/index.xml',
  '/feed.json',
  '/feed.rss',
]

export function completeUrl(input: string): string | undefined {
  const text = input.trim().replace(/^(feed:(\/\/)?|mailto:)/i, '')
  // The part behind # marks bookmarks of one person, see sync.ts. Nobody else may read them.
  if (!text || /\s/.test(text) || text.includes('#only-')) return undefined
  const isComplete = /^https?:\/\//i.test(text)
  const url = safeUrl(isComplete ? text : `https://${text}`)
  if (!url || isComplete) return url
  // A single word is more likely a search than the name of a computer at home, unless a port follows.
  const { hostname, port, username, password } = new URL(url)
  if (!hostname.includes('.') && !port) return undefined
  // An email address is no website, and the name in it is nobody's business there.
  if (username && !password) return undefined
  return isAtHome(url) ? url.replace('https:', 'http:') : url
}

/** Finds the feeds behind any address: a feed itself, a page that links to one, or a page with one in a usual place. */
export async function discover(input: string, http: Http): Promise<FeedCandidate[]> {
  const url = completeUrl(input)
  if (!url) return []
  const before = keptFeed(http, url)
  if (before) return [before]
  if (isPage(url)) return [describe(url, readFeed((await http(url)).text, url))]
  return feedsBehind(url, http).catch((error) => {
    if (error instanceof ShutOutError) return closedFeeds(url)
    // Some old websites only know http, and few people type that.
    const plain = url.replace('https:', 'http:')
    if (error instanceof UserError || input.includes('://') || plain === url) throw error
    return feedsBehind(plain, http)
  })
}

async function feedsBehind(url: string, http: Http): Promise<FeedCandidate[]> {
  const site = siteOf(url)
  const source = sourceOf(url)
  // Some large sites hide their feeds or refuse everything but browsers. The catalog knows theirs. But the blog of a
  // service is no answer to a link to something else there. Nor is an everyday outlet, which may be only a part of the
  // site, such as BBC Travel.
  const known = source
    ? []
    : catalog
        .filter((feed) => siteOf(feed.url) === site && !everyday.includes(feed))
        .map((feed) => feed.url)
  const page = await http(url, { headers: wantsFeed(url) }).catch((error) => {
    if (known.length === 0 && !source) throw error
    return { ok: false, text: '', url, headers: new Headers() }
  })
  const direct = page.ok ? attempt(page.text, page.url) : undefined
  if (direct && 'status' in page) {
    // Where a temporary redirect leads may change at any time.
    const address = page.movedTo ?? url
    return [keep(http, address, page, describe(address, direct))]
  }
  // A short link such as boxd.it/1a2b shows its service only after it was followed. But many services lead their own
  // front page to a longer address, and that still asks for the whole service.
  const isShort = hostOf(page.url) !== hostOf(url)
  const service = source ?? (isShort ? sourceOf(page.url) : undefined)
  const better = service ? await findAt(service, source ? url : page.url, http) : []
  if (better.length > 0) return better

  const links = linksOf(page, service)
  // At a known service, the usual places hold the feed of the whole service, not of what was asked for.
  const usual = service ? [] : guesses.map((path) => new URL(path, page.url).href)
  const more = known.length > 0 ? known : usual
  const urls = links.length > 0 ? links : more
  const { feeds, refused, keptOut, problem } = await visit(urls, http, urls !== usual)
  if (feeds.length > 0) return feeds
  // Its feeds are known, so without an answer the network is to blame, not the website.
  if (problem && urls === known) throw problem
  // The website has a feed and does not hand it out, or lets nobody but browsers in.
  if (links.length > 0 && refused) throw new UserError(refusal(links[0] ?? url, refused))
  if ('status' in page && page.status >= 400 && page.status !== 404)
    throw new UserError(refusal(url, page.status))
  return page.ok ? withoutFeed(page, url, Boolean(service), keptOut) : []
}

type Page = Pick<HttpResponse, 'ok' | 'text' | 'url' | 'headers'>

/** What is there without a feed: the page itself, when it is a list of articles, but not the one of a service. */
function withoutFeed(
  page: Page,
  url: string,
  isService: boolean,
  keptOut?: string,
): FeedCandidate[] {
  const list = isService ? undefined : listOn(page, url)
  if (list) return [list]
  // A website that keeps robots out may well have a feed.
  const closed = isChallenge(page) ? url : keptOut
  if (closed) throw new KeptOutError(hostOf(closed))
  return []
}

function listOn(page: Page, url: string): FeedCandidate | undefined {
  try {
    return { ...describe(url + pageMark, parsePage(page.text, page.url)), isPage: true }
  } catch {
    return undefined
  }
}

const refusal = (url: string, status: number) =>
  `${hostOf(url)} does not let Flugpost in right now (error ${status}). Some websites only answer to browsers, or refuse servers in data centers.`

/**
 * Reads several addresses at once. When one of them was refused, the answer has the number of the error. `keptOut` is
 * one where a check for robots came, as if nothing was wrong. `areFeeds` says that they are no guesses.
 */
async function visit(
  urls: string[],
  http: Http,
  areFeeds = true,
): Promise<{ feeds: FeedCandidate[]; refused?: number; keptOut?: string; problem?: unknown }> {
  let refused: number | undefined
  let keptOut: string | undefined
  let problem: unknown
  const found = await Promise.all(
    urls.slice(0, 8).map(async (candidate) => {
      try {
        const response = await http(candidate, { headers: wantsFeed(candidate) })
        if (!response.ok && response.status !== 404) refused = response.status
        const feed = response.ok ? attempt(response.text, response.url) : undefined
        if (response.ok && !feed && isChallenge(response)) keptOut = candidate
        return feed && keep(http, candidate, response, describe(candidate, feed))
      } catch (error) {
        problem = error
        return areFeeds && error instanceof ShutOutError ? closedFeed(candidate) : undefined
      }
    }),
  )
  // Websites offer the same feed in several formats. But their sections often share one title, too.
  const unique = new Map<string, FeedCandidate>()
  for (const feed of found) {
    if (!feed) continue
    const key = feed.isClosed
      ? feed.url
      : JSON.stringify([feed.title, feed.articles, feed.latest?.map(({ title }) => title)])
    if (!unique.has(key)) unique.set(key, feed)
  }
  return { feeds: [...unique.values()], refused, keptOut, problem }
}

/** Some pages do not link to their feed but name it, such as a channel on YouTube. */
function linksOf(page: { text: string; url: string }, source?: FeedSource): string[] {
  const inside = source && addressInside(source, page.text)
  return inside ? [inside] : feedLinks(page.text, page.url)
}

/** Why a service did not hand out a feed. */
function problemAt({ id, name, refused }: FeedSource, url: string, status: number): string {
  // Behind this one is a different website every time.
  if (id === 'wordpress') return refusal(url, status)
  if (status === 403 && refused) return refused
  return status < 500
    ? `${name} refuses to answer right now (${status}). Servers in data centers are often blocked there.`
    : `${name} has a problem right now or refuses this server (${status}). Try again later.`
}

export const isEmail = (text: string) => /^(mailto:)?[^@\s/:]+@[^@\s:]+$/i.test(text)

export const nothingAt = (text: string): string =>
  isEmail(text)
    ? 'This looks like an email address. To read newsletters, choose “Follow emails” in the menu on the Feeds page.'
    : `No articles were found at ${text}. Check the spelling, or try the name of the website.`

/** Finds feeds at a service from whatever a person typed there. */
export async function findAt(
  source: FeedSource,
  text: string,
  http: Http,
  language?: string,
): Promise<FeedCandidate[]> {
  if (source.gone) throw new UserError(source.gone)
  const known = addressAt(source, text, language)
  if (source.search && !known)
    return (await source.search(text, http, language)).map(({ url, title, about }) => ({
      url,
      title,
      description: about,
    }))
  const url = known ?? completeUrl(text)
  if (!url) return []
  const page = await http(url, { headers: { ...wantsFeed(url), ...source.headers } }).catch(
    (error) => {
      if (error instanceof ShutOutError) return undefined
      throw error
    },
  )
  if (!page) return closedFeeds(url)
  if (page.status === 403 || page.status === 429 || page.status >= 502)
    throw new UserError(problemAt(source, url, page.status))
  if (!page.ok) return []
  if (isPage(url)) {
    try {
      return [describe(url, readFeed(page.text, url))]
    } catch (error) {
      throw new UserError(error instanceof Error ? error.message : String(error))
    }
  }
  const feed = attempt(page.text, page.url)
  if (feed?.articles.length === 0) await refuseOrganization(url, http)
  // Behind the link of a post, WordPress has the feed of its comments. Only feeds of articles name this namespace.
  const isComments = source.id === 'wordpress' && !page.text.includes('xmlns:slash=')
  if (feed && !isComments) return [keep(http, url, page, describe(url, feed))]
  const { feeds } = await visit(linksOf(page, source), http)
  if (feeds.length === 0 && addressInside(source, page.text))
    throw new UserError(
      `${source.name} knows this name, but its feed does not answer right now. Try again in a few hours.`,
    )
  return feeds
}

/** GitHub has a feed for an organization too, but it stays empty. That of a person is only empty while they are quiet. */
async function refuseOrganization(url: string, http: Http): Promise<void> {
  const name = /^https:\/\/github\.com\/([^/]+)\.atom$/.exec(url)?.[1]
  if (!name) return
  const answer = await http(`https://api.github.com/users/${name}`).catch(() => undefined)
  if (answer?.ok && /"type":\s*"Organization"/.test(answer.text))
    throw new UserError(
      'GitHub has no news of an organization. Instead, enter one of its projects, such as tauri-apps/tauri.',
    )
}

function attempt(source: string, url: string): ParsedFeed | undefined {
  try {
    return parseFeed(source, url)
  } catch {
    return undefined
  }
}

const describe = (url: string, feed: ParsedFeed): FeedCandidate => ({
  url,
  title: feed.title,
  description: feed.description,
  siteUrl: feed.siteUrl,
  articles: feed.articles.length,
  perDay: articlesPerDay(
    feed.articles.map(({ publishedAt }) => publishedAt),
    Date.now(),
  ),
  latest: feed.articles.slice(0, 3).map(({ title, publishedAt }) => ({ title, publishedAt })),
})

function feedLinks(html: string, base: string): string[] {
  const links = new Set<string>()
  let depth = 0
  const parser = new Parser({
    // A page does not go this deep, and each step down takes the parser longer than the last.
    onopentagname() {
      if (++depth > 1000) parser.pause()
    },
    onclosetag() {
      depth--
    },
    onopentag(name, { rel = '', type = '', href }) {
      if (name !== 'link' || !/\balternate\b/i.test(rel) || !feedTypes.test(type)) return
      const url = safeUrl(href, base)
      if (url && !/\/comments\/feed|oembed|wp-json/.test(url)) links.add(url)
    },
  })
  parser.end(html)
  return [...links]
}
