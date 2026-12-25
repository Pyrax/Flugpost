import type { Article } from '../commands/articles.ts'

/** An article with the title and the summary that belong to one version of its text. */
export function inVersion(article: Article, hidden: boolean): Article {
  const { change } = article
  if (!change) return article
  const title = hidden ? null : change.title
  const excerpt = hidden ? null : change.excerpt
  return {
    ...article,
    title: title ?? change.originalTitle,
    excerpt: excerpt ?? change.originalExcerpt,
    ai: { title: title !== null, excerpt: excerpt !== null },
    change: { ...change, hidden },
  }
}
