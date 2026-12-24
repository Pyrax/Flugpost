import { catalog } from '../src/feed/catalog.ts'
import { discover, findAt } from '../src/feed/discover.ts'
import { readFeed } from '../src/feed/page.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { sources as known } from '../src/feed/sources.ts'
import { httpOver, wantsFeed } from '../src/http.ts'

/**
 * Visits every feed of the catalog and names those that are gone, empty or asleep. Then it tries the example of every
 * service that can be followed by a name.
 * With addresses behind the command it looks for feeds there instead.
 */
const month = 30 * 24 * 3_600_000
const http = httpOver(fetch)

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
const addresses = process.argv.slice(2)
for (const address of addresses) {
  const feeds = await discover(address, http).catch(reasonOf)
  const lines =
    typeof feeds === 'string'
      ? [feeds]
      : feeds.map(({ url, title, articles, latest }) => {
          const time = latest?.[0]?.publishedAt
          return `${url} (${title}, ${articles} articles, newest ${time ? new Date(time).toISOString().slice(0, 10) : 'unknown'})`
        })
  console.log([address, ...lines].join('\n  '))
}

const problems = await Promise.all(
  (addresses.length > 0 ? [] : catalog).map(async ({ title, url }) => {
    try {
      const { ok, status, url: end, text } = await http(url)
      if (!ok) return `${title}: ${url} answers with ${status}`
      const { articles } = parseFeed(text, end)
      const newest = Math.max(0, ...articles.map(({ publishedAt }) => publishedAt ?? 0))
      if (articles.length === 0) return `${title}: ${url} has no articles`
      if (newest < Date.now() - 4 * month)
        return `${title}: ${url} is silent since ${new Date(newest).toISOString().slice(0, 10)}`
      if (end !== url) console.log(`${title} moved to ${end}`)
    } catch (error) {
      return `${title}: ${url} fails with ${reasonOf(error)}`
    }
  }),
)

const sources = known.filter(({ gone }) => !gone)
const failures = await Promise.all(
  (addresses.length > 0 ? [] : sources).map(async (source) => {
    try {
      const feeds = await findAt(source, source.example, http)
      const [first] = feeds
      if (!first) return `${source.name}: nothing found for ${source.example}`
      const { ok, status, text } = await http(first.url, { headers: wantsFeed(first.url) })
      if (!ok) return `${source.name}: ${first.url} answers with ${status}`
      if (readFeed(text, first.url).articles.length === 0)
        return `${source.name}: ${first.url} has no articles`
    } catch (error) {
      return `${source.name}: ${source.example} fails with ${reasonOf(error)}`
    }
  }),
)
if (addresses.length === 0)
  console.log(`${failures.filter((text) => !text).length} of ${sources.length} services work.`)

const found = [...problems, ...failures].filter(Boolean)
if (addresses.length === 0)
  console.log(`${problems.filter((text) => !text).length} of ${catalog.length} feeds work.`)
if (found.length > 0) {
  console.error(found.join('\n'))
  process.exitCode = 1
}
