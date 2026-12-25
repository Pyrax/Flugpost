import { articlesPerDay } from '../src/feed/amount.ts'
import { catalog } from '../src/feed/catalog.ts'
import { discover, findAt } from '../src/feed/discover.ts'
import { readFeed } from '../src/feed/page.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { sources as known } from '../src/feed/sources.ts'
import { httpOver, wantsFeed } from '../src/http.ts'

/**
 * Visits every feed of the catalog and names those that are gone, empty or asleep. It also says where a feed sends a
 * very different amount each day than the catalog tells. Then it tries the example of every
 * service that can be followed by a name.
 * With addresses behind the command it looks for feeds there instead.
 */
const month = 30 * 24 * 3_600_000
const http = httpOver(fetch)

const reasonOf = (error: unknown) => {
  const { cause } = error as Error
  const reason = cause instanceof Error && ((cause as { code?: string }).code ?? cause.message)
  return `${error instanceof Error ? error.message : error}${reason ? ` (${reason})` : ''}`
}
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10)
const addresses = process.argv.slice(2)
for (const address of addresses) {
  const feeds = await discover(address, http).catch(reasonOf)
  const lines =
    typeof feeds === 'string'
      ? [feeds]
      : feeds.map(({ url, title, articles, latest, perDay }) => {
          const time = latest?.[0]?.publishedAt
          const amount = perDay ? `, about ${perDay} a day` : ''
          return `${url} (${title}, ${articles} articles${amount}, newest ${time ? dayOf(time) : 'unknown'})`
        })
  console.log([address, ...lines].join('\n  '))
}
if (addresses.length > 0) process.exit()

async function visit({ title, url, perDay }: (typeof catalog)[number]) {
  try {
    const { ok, status, url: end, text } = await http(url)
    if (!ok) return `${title}: ${url} answers with ${status}`
    const { articles } = parseFeed(text, end)
    const newest = Math.max(0, ...articles.map(({ publishedAt }) => publishedAt ?? 0))
    if (articles.length === 0) return `${title}: ${url} has no articles`
    if (newest < Date.now() - 4 * month) return `${title}: ${url} is silent since ${dayOf(newest)}`
    if (end !== url) console.log(`${title} moved to ${end}`)
    const now = articlesPerDay(
      articles.map(({ publishedAt }) => publishedAt),
      Date.now(),
    )
    if (now && (!perDay || Math.max(now / perDay, perDay / now) >= 2))
      console.log(`${title} sends about ${now} a day, and the catalog says ${perDay ?? 'nothing'}`)
  } catch (error) {
    return `${title}: ${url} fails with ${reasonOf(error)}`
  }
}

const waiting = [...catalog]
const problems: string[] = []
/** All of them at once would take too long to connect, and the last ones would seem to be gone. */
await Promise.all(
  Array.from({ length: 16 }, async () => {
    for (let feed = waiting.shift(); feed; feed = waiting.shift()) {
      const problem = await visit(feed)
      if (problem) problems.push(problem)
    }
  }),
)

const sources = known.filter(({ gone }) => !gone)
const failures = await Promise.all(
  sources.map(async (source) => {
    try {
      const [first] = await findAt(source, source.example, http)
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
console.log(`${failures.filter((text) => !text).length} of ${sources.length} services work.`)
console.log(`${catalog.length - problems.length} of ${catalog.length} feeds work.`)

const found = [...problems, ...failures].filter(Boolean)
if (found.length > 0) {
  console.error(found.join('\n'))
  process.exitCode = 1
}
