import { parseFeed as parse } from 'feedsmith'
import { type Node, parseContent, safeUrl } from '../content/nodes.ts'
import {
  countWords,
  escapeHtml,
  excerpt,
  firstImage,
  titleToLine,
  toLine,
  toText,
  withLinks,
} from '../content/text.ts'
import { playersOnlyIn } from '../content/whole.ts'
import { hashId } from '../id.ts'
import { communityOf, waysOf, withHost } from './discussion.ts'
import type { HubLinks } from './hub.ts'
import { inParagraphs, inSentences, teaserFrom } from './teaser.ts'

/**
 * To be raised when the same file gives another title or text than before. Then the first visit after the update takes
 * the difference quietly, instead of telling people that the website has edited its articles.
 */
const parserVersion = 5
export const readWith = `${parserVersion}:`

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
  links?: HubLinks
  articles: ParsedArticle[]
}

export interface ParsedArticle {
  guid: string
  url?: string
  /** Where people discuss it, when that is another page. */
  discussion?: string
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
  /** When the feed says that the article was last changed. Few do, and some name the time of the visit. */
  changedAt?: number
  /** When another device noticed an edit, see newsfiles/take.ts. */
  editedAt?: number
  /** Those that came inside of an email, by their numbers in its text, see mail/pictures.ts. */
  pictures?: Map<number, string>
}

interface Picture {
  url?: string
  width?: number | string
}

export interface RawItem {
  guid?: string
  url?: string
  /** The address of the comments. */
  comments?: string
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
  changed?: string
}

// biome-ignore lint/suspicious/noExplicitAny: feeds hold anything
type Loose = Record<string, any>

export const feedId = (url: string) => hashId(url)
export const articleId = (feed: string, guid: string) => hashId(`${feed}\n${guid}`)

/** A feed whose articles are read one by one, because each takes a moment. */
export interface OpenFeed extends Omit<ParsedFeed, 'articles'> {
  articles: Iterable<ParsedArticle>
}

/** Reads RSS, Atom, RDF and JSON Feed into one shape. Throws if the text is not a feed. */
export function parseFeed(source: string, feedUrl: string, now?: number): ParsedFeed {
  const feed = openFeed(source, feedUrl, now)
  return { ...feed, articles: [...feed.articles] }
}

export function openFeed(source: string, feedUrl: string, now = Date.now()): OpenFeed {
  const { format, feed } = parse(withNews(source, feedUrl).trimStart()) as {
    format: string
    feed: Loose
  }
  const isAtom = format === 'atom'
  const site = isAtom ? pickLink(feed.links) : (feed.link ?? feed.home_page_url)
  const siteUrl = safeUrl(site, feedUrl)
  const raw: RawItem[] = isAtom
    ? (feed.entries ?? []).map(fromAtom)
    : (feed.items ?? []).map((item: Loose) =>
        format === 'json' ? fromJson(item) : fromRss(item, feed.itunes?.image),
      )
  const title = titleOf(feed, feedUrl) || hostOf(siteUrl ?? feedUrl)
  const product = productOf(feedUrl)
  const above = feed.xml?.base && safeUrl(feed.xml.base, feedUrl)
  const shared = sharedIds(raw)
  function* articles(): Generator<ParsedArticle> {
    const seen = new Set<string>()
    for (const item of raw) {
      const base = item.base ? safeUrl(item.base, above ?? feedUrl) : above
      const guid = shared.has(item.guid) ? undefined : item.guid
      const article = normalize({ ...item, guid }, base ?? siteUrl ?? feedUrl, now)
      if (!article || seen.has(article.guid)) continue
      seen.add(article.guid)
      yield { ...article, title: withProduct(article.title, title, product) }
    }
  }
  return {
    title,
    description: toLine(feed.subtitle?.value ?? feed.description ?? '') || undefined,
    siteUrl,
    iconUrl: safeUrl(feed.icon ?? feed.favicon, feedUrl),
    logoUrl: safeUrl(feed.logo ?? feed.image?.url, feedUrl),
    lang: (feed.language ?? feed.xml?.lang ?? feed.dc?.languages?.[0])?.toLowerCase(),
    ttl: feed.ttl,
    links: hubLinks(feed),
    articles: articles(),
  }
}

/** Some feeds give several articles the same id, which then says nothing about any of them. */
function sharedIds(items: RawItem[]): Set<string | undefined> {
  const first = new Map<string | undefined, RawItem>()
  const shared = new Set<string | undefined>()
  for (const item of items) {
    const other = first.get(item.guid)
    if (!other) first.set(item.guid, item)
    else if (other.url !== item.url && other.title !== item.title) shared.add(item.guid)
  }
  return shared
}

function hubLinks({ links, atom, hubs, feed_url }: Loose): HubLinks {
  // Atom has these itself, RSS borrows them from there, and JSON has words of its own.
  const all: Loose[] = [atom?.links ?? links ?? []].flat()
  const find = (rel: string) => all.find((link) => link.rel === rel)?.href
  return { hub: find('hub') ?? hubs?.[0]?.url, self: find('self') ?? feed_url }
}

function titleOf({ title }: Loose, feedUrl: string): string {
  // Atom also says whether it is text or HTML.
  const own = shortTitle(titleToLine(title?.value ?? title ?? ''))
  // GitHub gives the feed of every person the same name.
  const person = /^https:\/\/github\.com\/([\w-]+)\.atom$/.exec(feedUrl)?.[1]
  return person && own === 'GitHub Public Timeline Feed' ? `${person} on GitHub` : own
}

/**
 * Google Trends gives no ids, links every search to the feed itself, and keeps the news about it in tags of its own.
 * Read as they are, all of them would be one empty article.
 */
function withNews(xml: string, feedUrl: string): string {
  if (!feedUrl.startsWith('https://trends.google.com/')) return xml
  return xml.replace(/<item>.*?<\/item>/gs, (item) => {
    const all = (tag: string, text = item) =>
      [...text.matchAll(new RegExp(`<${tag}>(.*?)</${tag}>`, 'gs'))].map(([, found = '']) => found)
    const [title = ''] = all('title')
    const [date = ''] = all('pubDate')
    const [picture] = all('ht:picture')
    const news = all('ht:news_item').flatMap((entry) => {
      const [name] = all('ht:news_item_title', entry)
      const [url] = all('ht:news_item_url', entry)
      return name && url ? [{ name, url }] : []
    })
    const list = news.map(({ name, url }) => `<li><a href="${url}">${name}</a></li>`).join('')
    return `<item><guid isPermaLink="false">${title} ${date}</guid><title>${title}</title><pubDate>${date}</pubDate>
      ${news[0] ? `<link>${news[0].url}</link>` : ''}
      ${picture ? `<enclosure url="${picture}" type="image/jpeg" length="0"/>` : ''}
      <description>${escapeHtml(list && `<ul>${list}</ul>`)}</description></item>`
  })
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
  const isNumber = /^(?:version |release )?v?\d+\.\d(?:[-+.]?\w)*$/i.test(title)
  const name = product ?? (isNumber ? feed : '')
  const plain = (text: string) => text.toLowerCase().replace(/[\s_.-]+/g, '')
  return name && !plain(title).includes(plain(name)) ? `${name} ${title}` : title
}

/** Newsletters and statistics add these to a link, and some change them at every visit. */
const withoutTracking = (url: string) =>
  url
    .replace(/(?<=[?&])(?:utm_\w+|fbclid|gclid|mc_[ce]id)=[^&#]*&?/g, '')
    .replace(/[?&](?=#|$)/, '')

/** Zones that feeds name and `Date.parse` does not know. */
const zones: Record<string, string> = {
  BST: '+0100',
  CET: '+0100',
  MEZ: '+0100',
  CEST: '+0200',
  MESZ: '+0200',
  EET: '+0200',
  EEST: '+0300',
  MSK: '+0300',
  IST: '+0530',
  HKT: '+0800',
  SGT: '+0800',
  JST: '+0900',
  KST: '+0900',
  AEST: '+1000',
  AEDT: '+1100',
}

/** When something was published, as far as that can be. Some programs write the year 1 when they do not know. */
export function readDate(date: string | null | undefined, now: number): number | undefined {
  const time = Date.parse((date ?? '').replace(/\b[A-Z]{3,4}$/, (name) => zones[name] ?? name))
  // A date in the future would pin an article to the top for ever.
  return time > 0 ? Math.min(time, now) : undefined
}

/**
 * Reddit puts a picture and the text beside it into a table, which would be drawn with its lines. The text may have tables
 * of its own.
 */
const frame = /^\s*<table> <tr><td>(?= <a href="https:\/\/www\.reddit\.com\/)/
const withoutFrame = (html: string) =>
  frame.test(html)
    ? html
        .replace(frame, '')
        .replace('</td><td>', '')
        .replace(/<\/td><\/tr><\/table>\s*$/, '')
    : html

/** Turns what a feed says about an article into one shape. */
export function normalize(item: RawItem, base: string, now: number): ParsedArticle | undefined {
  const url = safeUrl(item.url, base)
  const guid = item.guid ?? (url && withoutTracking(url)) ?? item.title
  if (!guid) return undefined
  const body = withoutFrame(item.content || item.summary || '')
  const nodes = parseContent(body, url ?? base)
  const text = toText(nodes)
  const title =
    titleToLine(item.title ?? '') ||
    excerpt(inSentences(inParagraphs(nodes)), 90) ||
    (url ? hostOf(url) : guid)
  const summary = item.summary && item.content ? parseContent(item.summary, url ?? base) : []
  const width = Number(item.image?.width)
  const photo = isIcon(item.image?.url, width) ? undefined : safeUrl(item.image?.url, base)
  const inside = firstImage(nodes)
  // The text of many podcasts has the player already.
  const hasPlayer = playersOnlyIn(parseContent(item.player ?? '', url ?? base), nodes).length === 0
  const ways = waysOf(url, item.comments, nodes)
  const whole = withHost(body, url, ways)
  return {
    guid,
    ...ways,
    // Scripts that write JSON sometimes cut an emoji in half.
    title: title.toWellFormed(),
    // Some feeds send only a link that says "Comments".
    excerpt: isOnlyLink(nodes) ? '' : (teaserFrom(summary) || teaserFrom(nodes)).toWellFormed(),
    content: (hasPlayer ? whole : `${item.player}${whole}`).toWellFormed(),
    text: text.toWellFormed(),
    author: toLine(item.author ?? '') || undefined,
    imageUrl: photo ?? inside?.src,
    // Several German outlets begin their teasers with a tiny photo. Many blogs have photos of 300 pixels in their text.
    isImageSmall: photo ? width < 400 : Number(inside?.width) < 200,
    tags: [
      ...new Set((item.tags ?? []).flatMap((tag) => (tag?.trim() ? [titleToLine(tag)] : []))),
    ].slice(0, 12),
    words: countWords(text),
    publishedAt: readDate(item.date, now),
    changedAt: readDate(item.changed, now),
  }
}

/** Faces and logos would be blown up on a front page. */
const isIcon = (address = '', width: number) =>
  width < 64 || /^https:\/\/avatars\.githubusercontent\.com\//.test(address)

/** "Phys.org - latest science and technology news stories" is a name with an advertisement behind it. */
export function shortTitle(title: string): string {
  // arXiv calls a search 'arXiv Query: search_query=all:"night trains"&id_list=&start=0&max_results=40'.
  const words = /^arXiv Query: search_query=all:"?(.+?)"?&id_list=/i.exec(title)?.[1]
  if (words) return `${words} · arXiv`
  // What a feed of Hacker News is about stands behind its name.
  if (title.length <= 32 || title.startsWith('Hacker News')) return title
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

/** The picture that a feed names beside the text. Some name it only as a file that belongs to the article. */
const pictureOf = (
  media: Loose | undefined,
  enclosures: Loose[] | undefined,
): Picture | undefined =>
  pickImage([
    ...(media?.contents ?? []),
    ...(media?.groups ?? []).flatMap((group: Loose) => group.contents ?? []),
  ]) ??
  media?.groups?.[0]?.thumbnails?.[0] ??
  media?.thumbnails?.[0] ??
  enclosures?.find(({ type }) => type?.startsWith('image/'))

/** Bing News leads every link through a page of its own, with a number that is new at every visit. */
const unwrapped = (url?: string) =>
  url && /^https?:\/\/www\.bing\.com\/news\/apiclick\.aspx\?/i.test(url)
    ? new URL(url).searchParams.get('url') || url
    : url

/**
 * A post on Mastodon has no title, and names its pictures, videos and sounds only beside the text. In other feeds, the
 * same place has one picture in several sizes.
 */
function filesOfPost(item: Loose) {
  const files: Loose[] = item.title
    ? []
    : (item.media?.contents ?? []).filter(({ url }: Loose) => url)
  const pictures = files.filter(
    ({ medium, type }) => medium === 'image' || /^image/.test(type ?? ''),
  )
  const tags = pictures.map(
    ({ url, description }) =>
      `<p><img src="${escapeHtml(url)}" alt="${escapeHtml(description?.value ?? '')}"></p>`,
  )
  return {
    player: player(files),
    first: pictures[0],
    // A single one stands above the text anyway.
    pictures: tags.length > 1 && !/<img/i.test(item.description ?? '') ? tags.join('') : '',
    about: files.find(({ description }) => description?.value)?.description.value,
  }
}

/** Some episodes of a podcast describe themselves only for iTunes. `cover` is that of the whole podcast. */
function fromRss(item: Loose, cover?: string): RawItem {
  const { itunes } = item
  const post = filesOfPost(item)
  const summary = item.description ?? itunes?.summary
  // Few feeds say that their ids are no addresses.
  const isAddress = item.guid?.isPermaLink !== false && /^(https?:\/)?\//i.test(item.guid?.value)
  return {
    guid: item.guid?.value ?? item.rdf?.about,
    url: unwrapped(item.link) ?? (isAddress ? item.guid.value : undefined),
    comments: item.comments,
    title: item.title ?? item.dc?.titles?.[0] ?? (summary ? undefined : post.about),
    summary,
    content: post.pictures
      ? `${item.content?.encoded ?? summary ?? ''}${post.pictures}`
      : item.content?.encoded,
    player: player(item.enclosures) || post.player,
    author: item.authors?.[0]?.name ?? item.dc?.creators?.[0] ?? itunes?.author,
    image:
      post.first ??
      pictureOf(item.media, item.enclosures) ??
      (itunes?.image === cover ? undefined : { url: itunes?.image }),
    tags: item.categories?.map((category: Loose) => category.name),
    date: item.pubDate ?? item.dc?.dates?.[0],
    // Some, such as the BBC, publish an article again after they have changed it.
    changed: item.atom?.updated ?? item.dcterms?.modified?.[0] ?? item.pubDate,
  }
}

/** Podcasts and videos can be played above their text. */
const player = (enclosures: Loose[] | undefined) => {
  const file = enclosures?.find(({ type, url }) => url && /^(audio|video)\//.test(type ?? ''))
  const tag = file?.type.startsWith('video/') ? 'video' : 'audio'
  return file ? `<${tag} src="${escapeHtml(file.url)}"></${tag}>` : ''
}

/**
 * In Atom, a single end of a line is only a space. arXiv has many in the middle of a sentence. Movable Type and others
 * forget that a text has no `&nbsp;`.
 */
const fromText = (text: string) =>
  withLinks(text.trim().replaceAll('&nbsp;', ' ')).replace(/(?:\r?\n){2,}/g, '<p>')

const fromPlain = (text: string) => fromText(text).replace(/\r?\n/g, '<br>')

function fromAtom(entry: Loose): RawItem {
  const description = entry.media?.groups?.[0]?.description?.value
  const enclosures = entry.links
    ?.filter(({ rel }: Loose) => rel === 'enclosure')
    .map(({ href, type }: Loose) => ({ url: href, type }))
  const text = (value?: Loose) =>
    value && (value.type === undefined || value.type === 'text')
      ? fromText(value.value ?? '')
      : value?.value
  return {
    // arXiv gives each revision of a paper an id of its own, such as 2005.14124v2.
    guid: entry.id?.replace(/^(https?:\/\/arxiv\.org\/abs\/.+?)v\d+$/, '$1v1'),
    url: pickLink(entry.links),
    base: entry.xml?.base,
    title: text(entry.title),
    summary: text(entry.summary) ?? (description && fromPlain(description)),
    content: text(entry.content),
    player: player(enclosures),
    author: entry.authors?.[0]?.name,
    image: pictureOf(entry.media, enclosures),
    tags: entry.categories?.map((category: Loose) => category.label ?? category.term),
    date: entry.published ?? entry.updated,
    changed: entry.updated,
  }
}

function fromJson(item: Loose): RawItem {
  return {
    guid: item.id,
    url: item.url ?? item.external_url,
    title: item.title,
    summary: item.summary && fromPlain(item.summary),
    content: item.content_html ?? (item.content_text && fromPlain(item.content_text)),
    player: player(item.attachments?.map(({ url, mime_type: type }: Loose) => ({ url, type }))),
    author: item.authors?.[0]?.name,
    image: { url: item.image ?? item.banner_image },
    tags: item.tags,
    date: item.date_published ?? item.date_modified,
    changed: item.date_modified,
  }
}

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

/** What people call the place of a discussion. */
export const placeOf = (url: string) => communityOf(url) ?? hostOf(url)
