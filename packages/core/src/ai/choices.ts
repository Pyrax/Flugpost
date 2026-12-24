import type { AiChoices, Settings } from '../settings.ts'

export type Choices = Pick<
  Settings['ai'],
  'titles' | 'summaries' | 'language' | 'articles' | 'instructions'
>

/** The closest choice wins: feed, then folder, then the general setting. */
export function choicesFor(
  general: Settings['ai'],
  folder?: AiChoices | null,
  feed?: AiChoices | null,
): Choices {
  return {
    titles: feed?.titles ?? folder?.titles ?? general.titles,
    summaries: feed?.summaries ?? folder?.summaries ?? general.summaries,
    language: feed?.language ?? folder?.language ?? general.language,
    articles: feed?.articles ?? folder?.articles ?? general.articles,
    // Wishes add up, because "keep it short" and "mention the price" can both be true.
    instructions: [general.instructions, folder?.instructions, feed?.instructions]
      .filter(Boolean)
      .join('\n'),
  }
}
