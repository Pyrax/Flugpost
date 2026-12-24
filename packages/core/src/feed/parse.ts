import { parseFeed as parse } from 'feedsmith'
import { type Node, parseContent, safeUrl } from '../content/nodes.ts'
import { countWords, escapeHtml, excerpt, firstImage, toLine, toText } from '../content/text.ts'
import { hashId } from '../id.ts'

export interface ParsedFeed {
  title: string
  description?: string
  siteUrl?: string
  iconUrl?: string
  /** Often a wide banner, so it is only the second choice for an icon. */
  logoUrl?: string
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
  /** The feed sent only a tiny version of the picture. */
  isImageSmall?: boolean
  tags: string[]
  words: number
  publishedAt?: number
}

interface Picture {
  url?: string
  width?: number | string
}

export interface RawItem {
  guid?: string
  url?: string
  title?: string
  summary?: string
  content?: string
  player?: string
  author?: string
  /** What addresses in it are relative to, when that is not the website. */
  base?: string
  image?: Picture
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
  const title = shortTitle(toLine(textOf(feed.title) ?? '')) || hostOf(siteUrl ?? feedUrl)
  const product = productOf(feedUrl)
  const above = feed.xml?.base && safeUrl(feed.xml.base, feedUrl)
  for (const item of raw) {
    const base = item.base ? safeUrl(item.base, above ?? feedUrl) : above
    const article = normalize(item, base ?? siteUrl ?? feedUrl, now)
    if (!article || seen.has(article.guid)) continue
    seen.add(article.guid)
    articles.push({ ...article, title: withProduct(article.title, title, product) })
  }
  return {
    title,
    description: toLine(textOf(feed.subtitle) ?? textOf(feed.description) ?? '') || undefined,
    siteUrl,
    iconUrl: safeUrl(feed.icon ?? feed.favicon, feedUrl),
    logoUrl: safeUrl(feed.logo ?? feed.image?.url, feedUrl),
    lang: (feed.language ?? feed.xml?.lang ?? feed.dc?.languages?.[0])?.toLowerCase(),
    ttl: typeof feed.ttl === 'number' ? feed.ttl : undefined,
    articles,
  }
}

/** The program or package whose new versions a feed announces, from its address. */
const productOf = (url: string): string | undefined =>
  (/^https:\/\/(?:github\.com|codeberg\.org)\/[^/]+\/([^/]+)\/(?:releases|tags)\b/.exec(url) ??
    /^https:\/\/gitlab\.com\/(?:[^/]+\/)+([^/]+)\/-\/tags/.exec(url) ??
    /^https:\/\/pypi\.org\/rss\/project\/([^/]+)/.exec(url) ??
    /^https:\/\/rubygems\.org\/gems\/([^/]+)/.exec(url) ??
    /^https:\/\/packagist\.org\/feeds\/package\.[^/]+\/([^/]+)\.rss/.exec(url) ??
    /^https:\/\/www\.nuget\.org\/packages\/([^/]+)/.exec(url))?.[1]

/** Many projects call a release only "v19.2.5". Outside of their own page nobody would know what that is. */
function withProduct(title: string, feed: string, product?: string): string {
  const isNumber = /^(?:version |release )?v?\d+(?:\.\d+)+(?:[-+.]?\w+)*$/i.test(title)
  const name = product ?? (isNumber ? feed : '')
  const plain = (text: string) => text.toLowerCase().replace(/[\s_.-]+/g, '')
  return name && !plain(title).includes(plain(name)) ? `${name} ${title}` : title
}

/** Newsletters and statistics add these to a link, and some change them at every visit. */
const withoutTracking = (url: string) =>
  url.replace(/([?&])(?:utm_\w+|fbclid|gclid|mc_[ce]id)=[^&#]*&?/g, '$1').replace(/[?&](?=#|$)/, '')

/** Turns what a feed says about an article into one shape. */
export function normalize(item: RawItem, base: string, now: number): ParsedArticle | undefined {
  const url = safeUrl(item.url, base)
  const guid = item.guid ?? (url && withoutTracking(url)) ?? item.title
  if (!guid) return undefined
  const body = item.content || item.summary || ''
  const nodes = parseContent(body, url ?? base)
  const text = toText(nodes)
  const teaser =
    (item.summary && item.content ? toText(parseContent(item.summary, url ?? base)) : '') || text
  const title = toLine(item.title ?? '') || excerpt(text, 90) || (url ? hostOf(url) : guid)
  const date = item.date ? Date.parse(item.date) : Number.NaN
  const width = Number(item.image?.width)
  const photo = isIcon(item.image?.url, width) ? undefined : safeUrl(item.image?.url, base)
  return {
    guid,
    url,
    title,
    // Some feeds send only a link that says "Comments".
    excerpt: isOnlyLink(nodes) ? '' : excerpt(teaser),
    content: `${item.player ?? ''}${body}`,
    text,
    author: toLine(item.author ?? '') || undefined,
    imageUrl: photo ?? firstImage(nodes),
    isImageSmall: Boolean(photo) && width < 400,
    tags: [
      ...new Set((item.tags ?? []).flatMap((tag) => (tag?.trim() ? [toLine(tag)] : []))),
    ].slice(0, 12),
    words: countWords(text),
    // A date in the future would pin an article to the top for ever.
    publishedAt: Number.isNaN(date) ? undefined : Math.min(date, now),
  }
}

/** Faces and logos would be blown up on a front page. */
const isIcon = (address = '', width: number) =>
  width < 64 || /^https:\/\/avatars\.githubusercontent\.com\//.test(address)

/** "Phys.org - latest science and technology news stories" is a name with an advertisement behind it. */
export function shortTitle(title: string): string {
  if (title.length <= 32) return title
  const [name = ''] = title.split(/\s+[|–—:·»\\-]\s+|:\s/)
  return name.length >= 3 ? name : title
}

const isOnlyLink = (nodes: Node[]): boolean =>
  nodes.length === 1 &&
  typeof nodes[0] === 'object' &&
  (nodes[0].tag === 'a' || (nodes[0].tag === 'p' && isOnlyLink(nodes[0].children)))

/** Feeds offer one picture in several sizes, often without saying that it is a picture. */
function pickImage(media: Loose[]): Picture | undefined {
  const pictures = media.filter(
    ({ url, medium, type }) =>
      url &&
      (medium === 'image' ||
        type?.startsWith('image/') ||
        (!medium && !type && !/\.(mp4|m3u8|mp3|webm|mov)\b/i.test(url))),
  )
  const width = (entry?: Loose) => Number(entry?.width) || 0
  const bySize = pictures.toSorted((a, b) => width(a) - width(b))
  return bySize.find((entry) => width(entry) >= 600) ?? bySize.at(-1)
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
    player: player(item.enclosures),
    author: personOf(item.authors?.[0]) ?? item.dc?.creators?.[0] ?? item.itunes?.author,
    image:
      pickImage(media) ??
      item.media?.thumbnails?.[0] ??
      item.enclosures?.find((entry: Loose) => entry.type?.startsWith('image/')),
    tags: item.categories?.map((category: Loose) => category.name),
    date: item.pubDate ?? item.dc?.dates?.[0],
  }
}

/** Podcasts and videos can be played above their text. */
const player = (enclosures: Loose[] | undefined) => {
  const file = enclosures?.find(({ type, url }) => url && /^(audio|video)\//.test(type ?? ''))
  const tag = file?.type.startsWith('video/') ? 'video' : 'audio'
  return file ? `<${tag} src="${escapeHtml(file.url)}"></${tag}>` : ''
}

const fromPlain = (text: string) => escapeHtml(text).replace(/\n{2,}/g, '<p>')

function fromAtom(entry: Loose): RawItem {
  const group = entry.media?.group ?? entry.media?.groups?.[0]
  const text = (value?: Loose) =>
    value && (value.type === undefined || value.type === 'text')
      ? fromPlain(value.value ?? '')
      : value?.value
  return {
    guid: entry.id,
    url: pickLink(entry.links),
    base: entry.xml?.base,
    title: text(entry.title),
    summary:
      text(entry.summary) ??
      (group?.description?.value ? fromPlain(group.description.value) : undefined),
    content: text(entry.content),
    author: personOf(entry.authors?.[0]),
    image: group?.thumbnails?.[0] ?? entry.media?.thumbnails?.[0],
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
    image: { url: item.image ?? item.banner_image },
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

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
