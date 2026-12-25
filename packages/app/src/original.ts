import type { Article } from '@flugpost/core'
import { inVersion } from '@flugpost/core/content/version'
import { useEffect } from 'react'
import { patchArticles, queries } from './data.ts'
import { store } from './store.ts'

export { inVersion } from '@flugpost/core/content/version'

type Chosen = Pick<Article, 'id' | 'original'>

/** What someone has just chosen here, until the engine tells the same. Whatever another device chooses later counts. */
const chosen = store<ReadonlyMap<string, boolean>>(new Map())
export const preferOriginal = (id: string, isPreferred?: boolean) =>
  chosen.set((now) => {
    const all = new Map(now)
    if (isPreferred === undefined) all.delete(id)
    else all.set(id, isPreferred)
    return all
  })
/** What was chosen on this device before the engine kept it. */
const former = store<string[]>([], 'originals').get()

/** Whether someone likes the original of an article better than what an AI wrote. */
export const isOriginal = ({
  id,
  original = queries.getQueryData<Article>(['articles.get', { id }])?.original,
}: Chosen) => chosen.get().get(id) ?? original ?? former.includes(id)

export function useIsOriginal(article: Chosen): boolean {
  const { id, original } = article
  const now = chosen.use().get(id)
  useEffect(() => {
    if (now !== undefined && now === original) preferOriginal(id)
  }, [id, now, original])
  return isOriginal(article)
}

/** The article whose versions someone compares right now. The one by AI is large there, below its title. */
export const comparing = store<string | undefined>(undefined)
/** Whether the original is what someone reads right now. */
export const readsOriginal = (article: Chosen) =>
  isOriginal(article) && comparing.get() !== article.id

/** Shows the title and the summary of one version, also in the lists that are open already. */
export function showVersion(article: Article, original: boolean): void {
  const { title, excerpt, ai, change } = inVersion(article, original)
  const patch = { title, excerpt, ai, change, original }
  patchArticles([article.id], patch)
}
