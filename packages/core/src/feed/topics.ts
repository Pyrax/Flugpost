/** In the order in which they are offered: first what most people read, and last what is for developers. */
export const topics = [
  'World',
  'Business',
  'Science',
  'Technology',
  'Culture',
  'Sport',
  'Cooking',
  'Health',
  'Travel',
  'Family',
  'Gardening',
  'Do it yourself',
  'Photography',
  'Games',
  'Trains',
  'Climate',
  'Space',
  'Design',
  'AI',
  'Development',
  'Security',
  'Threat intelligence',
] as const
export const languages = ['en', 'de', 'fr', 'es'] as const

export interface CatalogFeed {
  title: string
  url: string
  topic: (typeof topics)[number]
  language: (typeof languages)[number]
  about: string
  /** About how many articles it sends each day, when that is a lot. */
  perDay?: number
}

/** Feeds of one topic in one language. */
export const list = (
  topic: CatalogFeed['topic'],
  language: CatalogFeed['language'],
  feeds: [title: string, url: string, about: string, perDay?: number][],
) =>
  feeds.map(
    ([title, url, about, perDay]): CatalogFeed => ({ title, url, topic, language, about, perDay }),
  )
