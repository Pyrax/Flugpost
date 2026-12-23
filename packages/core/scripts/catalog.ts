import { catalog } from '../src/feed/catalog.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { httpOver } from '../src/http.ts'

/** Visits every feed of the catalog and names those that are gone, empty or asleep. */
const month = 30 * 24 * 3_600_000
const http = httpOver(fetch)

const problems = await Promise.all(
  catalog.map(async ({ title, url }) => {
    try {
      const { ok, status, url: end, text } = await http(url)
      if (!ok) return `${title}: ${url} answers with ${status}`
      const { articles } = parseFeed(text, end)
      const newest = Math.max(0, ...articles.map(({ publishedAt }) => publishedAt))
      if (articles.length === 0) return `${title}: ${url} has no articles`
      if (newest < Date.now() - 4 * month)
        return `${title}: ${url} is silent since ${new Date(newest).toISOString().slice(0, 10)}`
      if (end !== url) console.log(`${title} moved to ${end}`)
    } catch (error) {
      return `${title}: ${url} fails with ${error instanceof Error ? error.message : error}`
    }
  }),
)

const found = problems.filter(Boolean)
console.log(`${catalog.length - found.length} of ${catalog.length} feeds work.`)
if (found.length > 0) {
  console.error(found.join('\n'))
  process.exitCode = 1
}
