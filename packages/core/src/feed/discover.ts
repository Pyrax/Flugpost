import { Parser } from 'htmlparser2'
import { safeUrl } from '../content/nodes.ts'
import type { Http } from '../http.ts'
import { catalog } from './catalog.ts'
import { type ParsedFeed, parseFeed } from './parse.ts'

export interface FeedCandidate {
  url: string
  title: string
  description?: string
  siteUrl?: string
  articles: number
  latest?: { title: string; publishedAt?: number }[]
}

const feedTypes = /^application\/(rss\+xml|atom\+xml|feed\+json|json|rdf\+xml|xml)|^text\/xml/i
const guesses = ['/feed', '/rss', '/rss.xml', '/feed.xml', '/atom.xml', '/index.xml', '/feed.json']

export function completeUrl(input: string): string | undefined {
  const text = input.trim().replace(/^feed:(\/\/)?/i, '')
  if (!text || /\s/.test(text)) return undefined
  const isComplete = /^https?:\/\//i.test(text)
  const url = safeUrl(isComplete ? text : `https://${text}`)
  // Without https:// in front, a single word is more likely a search than the name of a computer at home.
  return url && (isComplete || new URL(url).hostname.includes('.')) ? url : undefined
}

/** Finds the feeds behind any address: a feed itself, a page that links to one, or a page with one in a usual place. */
export async function discover(input: string, http: Http): Promise<FeedCandidate[]> {
  const url = completeUrl(input)
  if (!url) return []
  // Some large sites hide their feeds or refuse everything but browsers. The catalog knows theirs.
  const site = siteOf(url)
  const known = catalog.filter((feed) => siteOf(feed.url) === site).map((feed) => feed.url)
  const page = await http(rewrite(url)).catch((error) => {
    if (known.length === 0) throw error
    return { ok: false, text: '', url }
  })
  const direct = page.ok ? attempt(page.text, page.url) : undefined
  if (direct) return [describe(page.url, direct)]

  const links = feedLinks(page.text, page.url)
  const more = known.length > 0 ? known : guesses.map((path) => new URL(path, page.url).href)
  const urls = links.length > 0 ? links : more
  const found = await Promise.all(
    urls.slice(0, 8).map(async (candidate) => {
      try {
        const response = await http(candidate)
        const feed = response.ok ? attempt(response.text, response.url) : undefined
        return feed ? describe(candidate, feed) : undefined
      } catch {
        return undefined
      }
    }),
  )
  const unique = new Map<string, FeedCandidate>()
  for (const feed of found)
    if (feed && !unique.has(feed.title + feed.articles))
      unique.set(feed.title + feed.articles, feed)
  return [...unique.values()]
}

/** The part of a host that names the site: news.example.org and www.example.org are both example.org. */
function siteOf(url: string): string {
  const parts = new URL(url).hostname.split('.')
  const isLong = /^(co|com|org|net|ac|gov)$/.test(parts.at(-2) ?? '') && parts.length > 2
  return parts.slice(isLong ? -3 : -2).join('.')
}

/** Sites whose feeds are not linked from the page people copy. */
function rewrite(url: string): string {
  const { hostname, pathname, origin } = new URL(url)
  if (/(^|\.)reddit\.com$/.test(hostname) && /^\/r\/[^/]+\/?$/.test(pathname))
    return `${origin}${pathname.replace(/\/$/, '')}/.rss`
  if (hostname === 'github.com' && /^\/[^/]+\/[^/]+\/?$/.test(pathname))
    return `${origin}${pathname.replace(/\/$/, '')}/releases.atom`
  return url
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
  latest: feed.articles.slice(0, 3).map(({ title, publishedAt }) => ({ title, publishedAt })),
})

export function feedLinks(html: string, base: string): string[] {
  const links: string[] = []
  const parser = new Parser({
    onopentag(name, attributes) {
      if (
        name !== 'link' ||
        !/\balternate\b/i.test(attributes.rel ?? '') ||
        !feedTypes.test(attributes.type ?? '')
      )
        return
      const url = safeUrl(attributes.href, base)
      if (url && !/\/comments\/feed|oembed|wp-json/.test(url)) links.push(url)
    },
  })
  parser.write(html)
  parser.end()
  return [...new Set(links)]
}
