import { catalog } from '../src/feed/catalog.ts'
import { discover } from '../src/feed/discover.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { httpOver } from '../src/http.ts'

/**
 * Visits every feed of the catalog and names those that are gone, empty or asleep.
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

const found = problems.filter(Boolean)
if (addresses.length === 0)
  console.log(`${catalog.length - found.length} of ${catalog.length} feeds work.`)
if (found.length > 0) {
  console.error(found.join('\n'))
  process.exitCode = 1
}
