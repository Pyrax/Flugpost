import { z } from 'zod'
import { command } from '../context.ts'
import { catalog, languages, topics } from '../feed/catalog.ts'

const browse = command({
  summary: 'Browse well-known feeds by topic and language',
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
    return catalog
      .filter(
        (feed) => (!topic || feed.topic === topic) && (!language || feed.language === language),
      )
      .filter((feed) =>
        words.every((word) =>
          `${feed.title} ${feed.about} ${feed.topic}`.toLowerCase().includes(word),
        ),
      )
      .map((feed) => ({ ...feed, subscribed: known.has(feed.url) }))
  },
})

const search = command({
  summary:
    'Get the address of a Google News feed for any search, such as a company or a place. For personal use only.',
  effect: 'read',
  input: z.object({
    query: z.string().trim().min(1, 'Enter what to look for.').max(120),
    language: z.enum(languages).default('en'),
  }),
  async run(_, { query, language }) {
    const country = { en: 'US', de: 'DE', fr: 'FR', es: 'ES' }[language]
    return {
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${language}&gl=${country}&ceid=${country}:${language}`,
      title: `${query} (Google News)`,
    }
  },
})

export const discoverCommands = { 'discover.browse': browse, 'discover.googleNews': search }
