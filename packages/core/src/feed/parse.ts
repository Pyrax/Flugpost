import { parseFeed as parse } from 'feedsmith'
import { parseContent, safeUrl } from '../content/nodes.ts'
import { countWords, excerpt, firstImage, toLine, toText } from '../content/text.ts'
import { hashId } from '../id.ts'

export interface ParsedFeed {
  title: string
  description?: string
  siteUrl?: string
  iconUrl?: string
  lang?: string
  /** Minutes the publisher asks readers to wait between visits. */
  ttl?: number
  articles: ParsedArticle[]
}

export interface ParsedArticle {
  guid: string
  url?: string
  title: string
  excerpt: string
  content: string
  text: string
  author?: string
  imageUrl?: string
  tags: string[]
  words: number
  publishedAt?: number
}

interface RawItem {
  guid?: string
  url?: string
  title?: string
  summary?: string
  content?: string
  author?: string
  image?: string
  tags?: (string | undefined)[]
  date?: string
}

// biome-ignore lint/suspicious/noExplicitAny: feeds hold anything
type Loose = Record<string, any>

export const feedId = (url: string) => hashId(url)
export const articleId = (feed: string, guid: string) => hashId(`${feed}\n${guid}`)

/** Reads RSS, Atom, RDF and JSON Feed into one shape. Throws if the text is not a feed. */
export function parseFeed(source: string, feedUrl: string, now = Date.now()): ParsedFeed {
  const { format, feed } = parse(source.trimStart()) as { format: string; feed: Loose }
  const isAtom = format === 'atom'
  const site = isAtom ? pickLink(feed.links) : (feed.link ?? feed.home_page_url)
  const siteUrl = safeUrl(site, feedUrl)
  const raw: RawItem[] = isAtom
    ? (feed.entries ?? []).map(fromAtom)
    : (feed.items ?? []).map(format === 'json' ? fromJson : fromRss)
  const seen = new Set<string>()
  const articles: ParsedArticle[] = []
  for (const item of raw) {
    const article = normalize(item, siteUrl ?? feedUrl, now)
    if (!article || seen.has(article.guid)) continue
    seen.add(article.guid)
    articles.push(article)
  }
  return {
    title: toLine(textOf(feed.title) ?? '') || hostOf(siteUrl ?? feedUrl),
    description: toLine(textOf(feed.subtitle) ?? textOf(feed.description) ?? '') || undefined,
    siteUrl,
    iconUrl: safeUrl(feed.icon ?? feed.favicon ?? feed.logo ?? feed.image?.url, feedUrl),
    lang: (feed.language ?? feed.xml?.lang ?? feed.dc?.languages?.[0])?.toLowerCase(),
    ttl: typeof feed.ttl === 'number' ? feed.ttl : undefined,
    articles,
  }
}

function normalize(item: RawItem, base: string, now: number): ParsedArticle | undefined {
  const url = safeUrl(item.url, base)
  const guid = item.guid ?? url ?? item.title
  if (!guid) return undefined
  const body = item.content || item.summary || ''
  const nodes = parseContent(body, url ?? base)
  const text = toText(nodes)
  const teaser =
    item.summary && item.content ? toText(parseContent(item.summary, url ?? base)) : text
  const title = toLine(item.title ?? '') || excerpt(text, 90) || (url ? hostOf(url) : guid)
  const date = item.date ? Date.parse(item.date) : Number.NaN
  return {
    guid,
    url,
    title,
    excerpt: excerpt(teaser || text),
    content: body,
    text,
    author: toLine(item.author ?? '') || undefined,
    imageUrl: safeUrl(item.image, base) ?? firstImage(nodes),
    tags: [
      ...new Set((item.tags ?? []).flatMap((tag) => (tag?.trim() ? [toLine(tag)] : []))),
    ].slice(0, 12),
    words: countWords(text),
    // A date in the future would pin an article to the top for ever.
    publishedAt: Number.isNaN(date) ? undefined : Math.min(date, now),
  }
}

function fromRss(item: Loose): RawItem {
  const media = [
    ...(item.media?.contents ?? []),
    ...(item.media?.groups ?? []).flatMap((group: Loose) => group.contents ?? []),
  ]
  return {
    guid: item.guid?.value ?? item.rdf?.about,
    url: item.link ?? (item.guid?.isPermaLink !== false ? item.guid?.value : undefined),
    title: item.title ?? item.dc?.titles?.[0],
    summary: item.description,
    content: item.content?.encoded,
    author: personOf(item.authors?.[0]) ?? item.dc?.creators?.[0] ?? item.itunes?.author,
    image:
      media.find((entry: Loose) => entry.medium === 'image' || entry.type?.startsWith('image/'))
        ?.url ??
      item.media?.thumbnails?.[0]?.url ??
      item.enclosures?.find((entry: Loose) => entry.type?.startsWith('image/'))?.url,
    tags: item.categories?.map((category: Loose) => category.name),
    date: item.pubDate ?? item.dc?.dates?.[0],
  }
}

function fromAtom(entry: Loose): RawItem {
  const group = entry.media?.group ?? entry.media?.groups?.[0]
  const text = (value?: Loose) =>
    value && (value.type === undefined || value.type === 'text')
      ? escapeHtml(value.value ?? '')
      : value?.value
  return {
    guid: entry.id,
    url: pickLink(entry.links),
    title: text(entry.title),
    summary:
      text(entry.summary) ??
      (group?.description?.value ? escapeHtml(group.description.value) : undefined),
    content: text(entry.content),
    author: personOf(entry.authors?.[0]),
    image: group?.thumbnails?.[0]?.url ?? entry.media?.thumbnails?.[0]?.url,
    tags: entry.categories?.map((category: Loose) => category.label ?? category.term),
    date: entry.published ?? entry.updated,
  }
}

function fromJson(item: Loose): RawItem {
  return {
    guid: item.id === undefined ? undefined : String(item.id),
    url: item.url ?? item.external_url,
    title: item.title,
    summary: item.summary && escapeHtml(item.summary),
    content: item.content_html ?? (item.content_text && escapeHtml(item.content_text)),
    author: personOf(item.authors?.[0] ?? item.author),
    image: item.image ?? item.banner_image,
    tags: item.tags,
    date: item.date_published ?? item.date_modified,
  }
}

const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : (value as Loose | undefined)?.value
const personOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : (value as Loose | undefined)?.name

const pickLink = (links?: Loose[]): string | undefined =>
  (
    links?.find((link) => link.rel === undefined || link.rel === 'alternate') ??
    links?.find((link) => link.rel !== 'self')
  )?.href

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n{2,}/g, '<p>')

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
