import type { Article } from '@flugpost/core'
import { inVersion } from '@flugpost/core/content/version'
import { patchArticles } from './data.ts'
import { store } from './store.ts'

export { inVersion } from '@flugpost/core/content/version'

/** The rewritten articles whose original someone liked better, on this device. */
const originals = store<string[]>([], 'originals')
export const preferOriginal = (id: string, isPreferred: boolean) =>
  originals.set((ids) => [
    ...ids.filter((entry) => entry !== id).slice(-300),
    ...(isPreferred ? [id] : []),
  ])
export const useIsOriginal = (id: string) => originals.use().includes(id)
export const isOriginal = (id: string) => originals.get().includes(id)

/** The article whose versions someone compares right now. The one by AI is large there, below its title. */
export const comparing = store<string | undefined>(undefined)
/** Whether the original is what someone reads right now. */
export const readsOriginal = (id: string) => isOriginal(id) && comparing.get() !== id

/** Shows the title and the summary of one version, also in the lists that are open already. */
export function showVersion(article: Article, original: boolean): void {
  const { title, excerpt, ai, change } = inVersion(article, original)
  const patch = { title, excerpt, ai, change }
  patchArticles([article.id], patch)
}
