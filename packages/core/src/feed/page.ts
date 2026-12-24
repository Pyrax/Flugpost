import { parseHTML } from 'linkedom'
import { breathe, collect } from '../breathe.ts'
import { isSensible } from '../content/nesting.ts'
import { safeUrl } from '../content/nodes.ts'
import { countWords, escapeHtml } from '../content/text.ts'
import {
  type OpenFeed,
  openFeed,
  type ParsedArticle,
  type ParsedFeed,
  shortTitle,
} from './parse.ts'
import { isChannel, parseChannel } from './telegram.ts'

/** Behind the address of a page this means: there is no feed, read the links on the page itself. It never leaves the app. */
export const pageMark = '#follow-page'
export const isPage = (url: string) => url.endsWith(pageMark)

/** Reads whatever is behind the address of a subscription. */
export function readFeed(text: string, url: string, now?: number): ParsedFeed {
  const feed = open(text, url, now)
  return { ...feed, articles: [...feed.articles] }
}

/** The same for work in the background, which lets others have their turn. */
export async function readCalmly(text: string, url: string, now: number): Promise<ParsedFeed> {
  await breathe()
  const feed = open(text, url, now)
  return { ...feed, articles: await collect(feed.articles) }
}

function open(text: string, url: string, now?: number): OpenFeed {
  if (!isPage(url)) return openFeed(text, url, now)
  const address = url.slice(0, -pageMark.length)
  return (isChannel(address) ? parseChannel : parsePage)(text, address, now)
}

const headings = 'h1, h2, h3, h4'
const line = (element: Element | null | undefined) =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim()
/** Menus and boxes at the side hold links too, but no news. */
const outside = 'nav, footer, aside, form, [role="navigation"], [role="menu"], [class*="cookie" i]'

interface Found {
  url: string
  title: string
  link: Element
  isHeading: boolean
  /** Links that look the same have the same shape. */
  shape: string
}

/** Turns a page that lists articles into a feed: finds the links that look like titles, with their date and photo. */
export function parsePage(html: string, url: string, now = Date.now()): ParsedFeed {
  if (!isSensible(html)) throw new Error('This page is too large to be read as a list of articles.')
  const { document } = parseHTML(html)
  const found = new Map<string, Found>()
  for (const link of document.querySelectorAll('a[href]') as unknown as Iterable<Element>) {
    const target = safeUrl(link.getAttribute('href') ?? undefined, url)?.replace(/#.*$/, '')
    if (!target || target === url || !isInside(target, url) || link.closest(outside)) continue
    const heading = link.closest(headings) ?? link.querySelector(headings)
    const title = line(heading ?? link)
    if (title.length < 12 || title.length > 300) continue
    const old = found.get(target)
    if (old && (old.isHeading || !heading)) continue
    found.set(target, {
      url: target,
      title,
      link,
      isHeading: Boolean(heading),
      shape: shapeOf(heading ?? link),
    })
  }
  const articles = pick([...found.values()])
    .slice(0, 40)
    .map((entry, index) => toArticle(entry, url, now, index))
  if (articles.length < 3) throw new Error('This page has no list of articles.')
  const icon = document.querySelector('link[rel~="icon"][href]')?.getAttribute('href')
  return {
    title: shortTitle(line(document.querySelector('title'))) || new URL(url).hostname,
    description:
      document.querySelector('meta[name="description"]')?.getAttribute('content') ?? undefined,
    siteUrl: url,
    iconUrl: safeUrl(icon ?? undefined, url),
    lang: document.documentElement?.getAttribute('lang')?.toLowerCase() || undefined,
    articles,
  }
}

/** Titles are mostly headings. Where they are not, the largest group of similar long links is the list. */
function pick(found: Found[]): Found[] {
  const titles = found.filter(({ isHeading }) => isHeading)
  if (titles.length >= 3) return titles
  const groups = Map.groupBy(found, ({ shape }) => shape)
  const weight = (group: Found[]) =>
    group.length < 3 ? 0 : group.reduce((sum, { title }) => sum + Math.min(title.length, 80), 0)
  return [...groups.values()].sort((a, b) => weight(b) - weight(a))[0] ?? []
}

/** The part of a host that names the site: news.example.org and www.example.org are both example.org. */
export function siteOf(url: string): string {
  const parts = new URL(url).hostname.split('.')
  const isLong = /^(co|com|org|net|ac|gov)$/.test(parts.at(-2) ?? '') && parts.length > 2
  return parts.slice(isLong ? -3 : -2).join('.')
}

const isInside = (target: string, url: string) =>
  siteOf(target) === siteOf(url) && new URL(target).pathname.length > 6

function shapeOf(element: Element): string {
  const parts: string[] = []
  for (let at: Element | null = element; at && parts.length < 4; at = at.parentElement)
    parts.push(`${at.tagName}.${(at.getAttribute('class') ?? '').split(/\s+/)[0]}`)
  return parts.join('<').replace(/\d+/g, '')
}

function toArticle(
  { url, title, link }: Found,
  base: string,
  now: number,
  index: number,
): ParsedArticle {
  const card = cardOf(link)
  const time = card.querySelector('time[datetime], [datetime]')?.getAttribute('datetime')
  const date = time ? Date.parse(time) : Number.NaN
  const summary = ([...card.querySelectorAll('p')] as Element[])
    .map(line)
    .filter((text) => text.length > 40 && text !== title)
    .sort((a, b) => b.length - a.length)[0]
  const image = card.querySelector('img')
  const source =
    image?.getAttribute('data-src') ||
    image?.getAttribute('src') ||
    image?.getAttribute('srcset')?.split(/[\s,]/)[0]
  return {
    guid: url,
    url,
    title,
    excerpt: summary ?? '',
    content: summary ? `<p>${escapeHtml(summary)}</p>` : '',
    text: summary ?? '',
    imageUrl: source?.startsWith('data:') ? undefined : safeUrl(source ?? undefined, base),
    tags: [],
    words: countWords(summary ?? ''),
    // Without a date the order of the page is kept.
    publishedAt: Number.isNaN(date) ? now - index * 1000 : Math.min(date, now),
  }
}

/** The largest box around a link that holds no other article. */
function cardOf(link: Element): Element {
  const href = link.getAttribute('href')
  let card = link
  for (let up = 0; up < 6 && card.parentElement; up++) {
    const next = card.parentElement
    const others = [...next.querySelectorAll('a[href]')] as Element[]
    if (others.some((other) => other.getAttribute('href') !== href && isTitle(other))) break
    card = next
  }
  return card
}

const isTitle = (link: Element) =>
  Boolean(link.closest(headings) ?? link.querySelector(headings)) || line(link).length > 40
