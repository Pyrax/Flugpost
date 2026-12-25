import type { Article } from '@flugpost/core'
import { patchArticles } from './data.ts'
import { store } from './store.ts'

/** The rewritten articles whose original someone liked better, on this device. */
const originals = store<string[]>([], 'originals')
export const preferOriginal = (id: string, isPreferred: boolean) =>
  originals.set((ids) => [
    ...ids.filter((entry) => entry !== id).slice(-300),
    ...(isPreferred ? [id] : []),
  ])
export const useIsOriginal = (id: string) => originals.use().includes(id)
export const isOriginal = (id: string) => originals.get().includes(id)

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

/** Shows the title and the summary of one version, also in the lists that are open already. */
export function showVersion(article: Article, original: boolean): void {
  const { title, excerpt, ai, change } = inVersion(article, original)
  const patch = { title, excerpt, ai, change }
  patchArticles([article.id], patch)
}
