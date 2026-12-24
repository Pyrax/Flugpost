import { catalog } from '../packages/core/src/feed/catalog.ts'
import { findAt } from '../packages/core/src/feed/discover.ts'
import { readFeed } from '../packages/core/src/feed/page.ts'
import { sources } from '../packages/core/src/feed/sources.ts'
import { httpOver, wantsFeed } from '../packages/core/src/http.ts'

// When real feeds publish, what their websites say about caching, and which name a hub.
const http = httpOver(fetch)
const names = ['etag', 'last-modified', 'cache-control', 'expires', 'date', 'age', 'link', 'retry-after', 'server']
const run = async <T>(list: T[], at: number, work: (item: T) => Promise<void>) => {
  let next = 0
  await Promise.all(
    Array.from({ length: at }, async () => {
      while (next < list.length) await work(list[next++] as T)
    }),
  )
}
const look = async (kind: string, title: string, url: string) => {
  try {
    const first = await http(url, { headers: wantsFeed(url) })
    const { ok, status, url: end, text, headers } = first
    const seen = Object.fromEntries(names.map((name) => [name, headers.get(name)]).filter(([, value]) => value))
    if (!ok) return console.log(`@@${JSON.stringify({ kind, title, url, status, seen })}`)
    const again: Record<string, string> = wantsFeed(url)
    if (seen.etag) again['If-None-Match'] = seen.etag
    if (seen['last-modified']) again['If-Modified-Since'] = seen['last-modified']
    const second = await http(end, { headers: again })
    const feed = readFeed(text, end)
    const head = text.slice(0, 6000)
    const links = [...head.matchAll(/<(?:\w+:)?link\b[^>]*\brel=["'](?:hub|self)["'][^>]*>/g)].map(([tag]) => tag.slice(0, 300))
    console.log(
      `@@${JSON.stringify({
        kind, title, url, end, status, seen, size: text.length, second: second.status, same: second.text === text,
        ttl: feed.ttl, period: /<sy:updatePeriod>\s*(\w+)/.exec(head)?.[1], frequency: /<sy:updateFrequency>\s*(\w+)/.exec(head)?.[1],
        skip: /<skip(Hours|Days)>/.test(head), links, times: feed.articles.map(({ publishedAt }) => publishedAt ?? 0),
      })}`,
    )
  } catch (error) {
    console.log(`@@${JSON.stringify({ kind, title, url, error: String(error).slice(0, 120) })}`)
  }
}
await run(catalog, 16, ({ title, url }) => look('catalog', title, url))
await run(sources.filter(({ gone }) => !gone), 8, async (source) => {
  const [first] = await findAt(source, source.example, http).catch(() => [])
  if (first) await look('source', source.name, first.url)
})
process.exit()
