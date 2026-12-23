import type { ArticleRow } from '@flugpost/core'
import { useQuery } from '@tanstack/react-query'
import { type ListInput, patchArticles, queries, useClient, useMarks, useRun } from './data.ts'
import { plural, t } from './language.ts'
import type { Route } from './route.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'

export const refreshing = store(false)

export function inputOf({ view, id }: Route): ListInput {
  switch (view) {
    case 'unread':
    case 'bookmarks':
    case 'alerts':
      return { view }
    case 'feed':
      return { feedId: id }
    case 'folder':
      return { folderId: id }
    case 'search':
      return { query: id }
    default:
      return {}
  }
}

export function useRefresh() {
  const run = useRun()
  return async (id?: string) => {
    if (refreshing.get()) return
    refreshing.set(true)
    const result = await run('feeds.refresh', { id })
    refreshing.set(false)
    if (!result) return
    await queries.invalidateQueries({ queryKey: ['articles.list'] })
    toast(
      result.added > 0
        ? plural(result.added, '{n} new article', '{n} new articles')
        : t('Nothing new'),
    )
  }
}

export function useMarkAll() {
  const run = useRun()
  const marks = useMarks()
  return async (input: ListInput) => {
    const { view: _, limit: __, cursor: ___, since: ____, ...scope } = input
    const result = await run('articles.markAllRead', scope)
    if (!result) return
    const { ids } = result
    if (ids.length === 0) return toast(t('Everything was read already'))
    patchArticles(ids, { read: true })
    toast(plural(ids.length, '{n} marked as read', '{n} marked as read'), {
      undo: () => void marks.read(ids, false),
    })
  }
}

/** Tells whether something newer than the list has arrived, without moving the list under the reader. */
export function useNewer(input: ListInput, top: ArticleRow | undefined, newest: boolean) {
  const client = useClient()
  const { data } = useQuery({
    queryKey: ['head', input],
    queryFn: () => client.call('articles.list', { ...input, limit: 20 }),
    enabled: Boolean(top) && newest && !input.query,
    staleTime: Number.POSITIVE_INFINITY,
  })
  if (!data || !top) return 0
  return data.articles.filter(
    ({ fetchedAt, publishedAt }) => fetchedAt > top.fetchedAt && publishedAt > top.publishedAt,
  ).length
}
