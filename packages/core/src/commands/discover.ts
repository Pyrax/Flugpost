import { z } from 'zod'
import { command, UserError } from '../context.ts'
import { catalog } from '../feed/catalog.ts'
import { KeptOutError } from '../feed/challenge.ts'
import { completeUrl, discover, findAt } from '../feed/discover.ts'
import type { FeedSource } from '../feed/sources/types.ts'
import { sources } from '../feed/sources.ts'
import { languages, topics } from '../feed/topics.ts'
import { isHeldUp, signInFirst } from '../online.ts'

const browse = command({
  summary:
    'Browse well-known feeds by topic and language. A query searches every language, and the chosen one comes first.',
  effect: 'read',
  input: z.object({
    topic: z.enum(topics).optional(),
    language: z.enum(languages).optional(),
    query: z.string().trim().max(80).optional(),
  }),
  async run({ db, userId }, { topic, language, query }) {
    const rows = await db.all<{ url: string }>(
      'SELECT f.url FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? AND s.deleted = 0',
      [userId],
    )
    const known = new Set(rows.map((row) => row.url))
    const words = query?.toLowerCase().split(/\s+/) ?? []
    const isChosen = (feed: { language: string }) => !language || feed.language === language
    return catalog
      .filter((feed) => (!topic || feed.topic === topic) && (query || isChosen(feed)))
      .filter((feed) =>
        words.every((word) =>
          `${feed.title} ${feed.about} ${feed.topic}`.toLowerCase().includes(word),
        ),
      )
      .sort(
        (a, b) =>
          Number(isChosen(b)) - Number(isChosen(a)) ||
          topics.indexOf(a.topic) - topics.indexOf(b.topic),
      )
      .map((feed) => ({ ...feed, subscribed: known.has(feed.url) }))
  },
})

const sourceList = command({
  summary:
    'List the services that can be followed by a name instead of an address, such as YouTube, Bluesky, GitHub, podcasts or a Google News search',
  effect: 'read',
  input: z.object({}),
  run: async () =>
    sources
      .filter(({ gone }) => !gone)
      .map(({ id, name, group, about, label, example, note, isPopular }) => ({
        id,
        name,
        group,
        about,
        label,
        example,
        note,
        isPopular,
      })),
})

const findInSource = command({
  summary:
    'Find feeds at one of the services, from a name, a link or search words. Subscribe to one with feeds.add.',
  effect: 'read',
  opens: 'text',
  input: z.object({
    source: z.enum(sources.map(({ id }) => id) as [string, ...string[]]),
    text: z.string().trim().min(1, 'Enter a name.').max(500),
    language: z.enum(languages).default('en'),
  }),
  async run(context, { source: id, text, language }) {
    const { http } = context
    const source = sources.find((entry) => entry.id === id) as FeedSource
    const feeds = await findAt(source, text, http, language).catch((error) => {
      if (error instanceof UserError) throw error
      throw new UserError(
        source.id === 'wordpress'
          ? 'This website could not be reached. Check the address and your connection.'
          : `${source.name} could not be reached. Try again later.`,
      )
    })
    // The address may name its feed on the page, or have it in another usual place.
    let problem: unknown
    if (feeds.length === 0 && completeUrl(text) && !source.search)
      feeds.push(
        ...(await discover(text, http).catch((error) => {
          problem = error
          return []
        })),
      )
    if (feeds.length === 0 && (await isHeldUp(context, completeUrl(text) ?? '')))
      throw new UserError(signInFirst)
    if (feeds.length === 0 && problem instanceof KeptOutError) throw problem
    if (feeds.length === 0)
      throw new UserError(`Nothing was found there. An example: ${source.example}`)
    return { feeds }
  },
})

export const discoverCommands = {
  'discover.browse': browse,
  'discover.sources': sourceList,
  'discover.find': findInSource,
}
