/** Below this many words, a feed most likely sends only the beginning of its articles. */
export const teaserWords = 120

interface Texts {
  content: string
  full: string | null
  /** The feed changed the article after its whole text was loaded. */
  isOutdated: boolean
  /** Words of the text that counts now. */
  words: number
}

/**
 * The text of an article. After a correction, an old whole text is still better than a teaser, because the website
 * may no longer have it.
 */
export const textOf = ({ content, full, isOutdated, words }: Texts): string =>
  full !== null && (!isOutdated || words < teaserWords) ? full : content
