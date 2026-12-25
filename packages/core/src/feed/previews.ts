import { sideBySide } from '../breathe.ts'
import { safeUrl } from '../content/nodes.ts'
import { excerpt, htmlToText, toLine } from '../content/text.ts'
import type { System } from '../context.ts'
import type { Statement } from '../db.ts'
import { type Http, mayOpen } from '../http.ts'
import { announceRulings } from '../judging.ts'
import { hostIn, isOnline } from '../online.ts'
import { judgeRewritten } from '../rulings.ts'
import { indexAgainStatement } from '../search.ts'
import { untilWifiEnds } from '../wifi.ts'

export interface Preview {
  imageUrl?: string
  excerpt?: string
  /** Words of the whole article. */
  words?: number
}

const hour = 3600_000

/** Reads the picture and the teaser that a page offers to social networks. */
export function readPreview(html: string, url: string): Preview {
  const facts = new Map<string, string>()
  for (const [tag] of html.matchAll(/<meta\s[^<>]+>/gi)) {
    const name = attribute(tag, 'property') ?? attribute(tag, 'name')
    const content = attribute(tag, 'content')
    if (name && content && !facts.has(name.toLowerCase())) facts.set(name.toLowerCase(), content)
  }
  const get = (...names: string[]) => names.map((name) => facts.get(name)).find(Boolean)
  const image = get('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image')
  // Anything this small is a logo.
  const isSmall = Number(get('og:image:width') ?? 1000) < 300
  return {
    imageUrl: image && !isSmall ? safeUrl(toLine(image), url) : undefined,
    excerpt:
      excerpt(toLine(get('og:description', 'description', 'twitter:description') ?? '')) ||
      undefined,
    words: lengthOf(html, get),
  }
}

/** Some websites tell search engines how many words an article has, or social networks how many minutes it takes. */
function lengthOf(html: string, get: (name: string) => string | undefined): number | undefined {
  const words = Number(/"wordCount"\s*:\s*"?(\d{2,6})\b/.exec(html)?.[1] ?? 0)
  if (words > 0) return words
  for (const at of [1, 2]) {
    const isTime = /reading time|lesezeit|lecture|lectura/i.test(get(`twitter:label${at}`) ?? '')
    const minutes = isTime ? Number.parseInt(get(`twitter:data${at}`) ?? '', 10) : 0
    if (minutes > 0) return minutes * 220
  }
  return undefined
}

function attribute(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)
  return match?.[1] ?? match?.[2]
}

/** The largest icon that a website names, or the one at the usual place. `logo` is what its feed names. */
export async function findIcon(
  http: Http,
  siteUrl: string,
  logo: string | undefined,
): Promise<string | undefined> {
  const page = await visit(http, siteUrl).catch(() => undefined)
  if (!page?.ok && logo) return logo
  // Whoever gets no answer is asked again after the next visit. But a page that is only for people never comes.
  if (!page || page.status === 429 || page.status >= 500) return undefined
  const icons = [...page.text.matchAll(/<link\s[^<>]+>/gi)].flatMap(([tag]) => {
    const rel = attribute(tag, 'rel')?.toLowerCase() ?? ''
    const url = safeUrl(toLine(attribute(tag, 'href') ?? ''), page.url)
    if (!url || !/(^|\s)(icon|apple-touch-icon(-precomposed)?)(\s|$)/.test(rel)) return []
    const size =
      Number.parseInt(attribute(tag, 'sizes') ?? '', 10) || (/apple/.test(rel) ? 180 : 16)
    return [{ url, size: /\.svg(\?|$)/.test(url) ? 200 : size }]
  })
  // Large enough for a sharp picture, but no more than that.
  const [best] = icons.sort((a, b) => Math.abs(a.size - 180) - Math.abs(b.size - 180))
  return best?.url ?? new URL('/favicon.ico', page.url).href
}

const visit = (http: Http, url: string) =>
  http(url, { maxBytes: 200_000, onlyStart: true, timeout: 8000 })

interface Row {
  id: string
  feed_id: string
  url: string
  feed_url: string
  excerpt: string
  content: string
  image_url: string | null
  image_small: number
}

/**
 * Many feeds leave out the picture or the teaser. The page of a new article is asked for them, once.
 * Returns whether there may be more to do.
 */
export async function fillGaps(system: System, limit = 48): Promise<boolean> {
  const { db, http, host, now } = system
  const begin = now()
  // The pages of Google News say nothing about an article, and those of Reddit only count its votes.
  const rows = await db.all<Row>(
    `SELECT a.id, a.feed_id, a.url, f.url AS feed_url, a.excerpt, coalesce(a.full_content, a.content) AS content, a.image_url, a.image_small
      FROM articles a JOIN feeds f ON f.id = a.feed_id
      WHERE a.looked_up = 0 AND a.published_at > ? AND a.url IS NOT NULL AND a.url NOT LIKE 'https://news.google.com/%'
      AND a.url NOT LIKE 'https://www.reddit.com/%'
      AND (a.image_url IS NULL OR a.image_small = 1 OR a.excerpt = '')
      AND EXISTS (SELECT 1 FROM subscriptions s LEFT JOIN settings x ON x.user_id = s.user_id AND x.key = 'previews'
        WHERE s.feed_id = a.feed_id AND s.deleted = 0 AND coalesce(x.value, 'true') = 'true')
      ORDER BY a.published_at DESC LIMIT ?`,
    [now() - 48 * hour, limit],
  )
  const waits = untilWifiEnds(system)
  if (rows.length === 0 || (await waits())) return false
  const statements: Statement[] = []
  /** The same for articles whose page gave no answer, and the websites of those. */
  const unanswered: Statement[] = []
  const silent = new Set<string | undefined>()
  /** Feeds with a picture on one of these articles. */
  const withPicture = new Set<string>()
  const teasers: { id: string; title: null; summary: string }[] = []
  const visits = rows.map((row) => async () => {
    let list = statements
    const page = mayOpen(row.url, row.feed_url)
      ? await visit(http, row.url).catch(() => {
          list = unanswered
          silent.add(hostIn(row.url))
        })
      : undefined
    const found: Preview = page?.ok ? readPreview(page.text, page.url) : {}
    if (found.imageUrl && !mayOpen(found.imageUrl, row.feed_url)) found.imageUrl = undefined
    const image =
      (row.image_small ? found.imageUrl : undefined) ?? row.image_url ?? found.imageUrl ?? null
    if (image) withPicture.add(row.feed_id)
    list.push({
      sql: 'UPDATE articles SET looked_up = 1, image_url = ?, excerpt = ?, whole_words = ? WHERE id = ?',
      params: [image, row.excerpt || found.excerpt || '', found.words ?? null, row.id],
    })
    if (row.excerpt || !found.excerpt) return
    statements.push(indexAgainStatement(row.id, htmlToText(row.content)))
    teasers.push({ id: row.id, title: null, summary: found.excerpt })
  })
  // When none of eight answers, there is probably no network, and all this comes again every minute until there is one.
  const isHopeless = () => unanswered.length >= 8 && statements.length === 0
  await sideBySide(
    visits.map((visit) => async () => {
      if (!isHopeless() && !(await waits())) await visit()
    }),
    8,
  )
  // Without a network, they are asked again the next time.
  const isOver =
    silent.size > 0 &&
    ((await host.wasAway?.(begin)) || (await waits()) || (await isOnline(system, silent)) === false)
  if (!isOver) statements.push(...unanswered)
  if (statements.length === 0) return false
  // The same picture on several articles is the logo of the site. A server pays for each row that
  // it reads, so only the latest articles are compared.
  for (const id of withPicture)
    statements.push({
      sql: `WITH latest AS (SELECT id, looked_up, image_url FROM articles WHERE feed_id = ? ORDER BY published_at DESC LIMIT 100)
        UPDATE articles SET image_url = NULL WHERE id IN (SELECT id FROM latest WHERE looked_up = 1 AND image_url IN
          (SELECT image_url FROM latest GROUP BY image_url HAVING count(*) > 2))`,
      params: [id],
    })
  // Before they are stored, because a rule only counts for what an article did not say until now.
  const found = await judgeTeasers(system, teasers)
  await db.batch(statements)
  system.emit({
    type: 'changed',
    topics: teasers.length > 0 ? ['articles', 'feeds', 'notices'] : ['articles'],
  })
  await announceRulings(system, found)
  return rows.length === limit && !isOver
}

async function judgeTeasers({ db, now }: System, teasers: Parameters<typeof judgeRewritten>[1]) {
  if (teasers.length === 0) return []
  const people = await db.all<{ userId: string }>(
    'SELECT DISTINCT user_id AS userId FROM rules WHERE enabled = 1 AND deleted = 0',
  )
  const found: string[] = []
  for (const { userId } of people)
    found.push(...(await judgeRewritten({ db, userId, now }, teasers)))
  return found
}
