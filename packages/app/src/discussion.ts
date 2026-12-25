import { type ArticleRow, placeOf } from '@flugpost/core'
import { communityOf } from '@flugpost/core/feed/discussion'
import { t } from './language.ts'

interface Discussion {
  url: string
  label: string
  /** Such as a question on Hacker News. The article has no other page, so this is also the way to its website. */
  isItself: boolean
}

/** Where people talk about an article. */
export function discussionOf(
  article: Pick<ArticleRow, 'url' | 'discussion'>,
): Discussion | undefined {
  const { url, discussion } = article
  const page = discussion ?? (communityOf(url) ? url : undefined)
  if (!page) return undefined
  return {
    url: page,
    label: t('Discussion on {place}', { place: placeOf(page) }),
    isItself: page === url,
  }
}
