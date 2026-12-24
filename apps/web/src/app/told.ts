import { queries, useClient } from '@flugpost/app/data'
import { useEffect } from 'react'
import { toldOffer } from './arrivals.ts'

/** Fetches what a message of the server was about, after someone has tapped on it. */
export function useTold(): void {
  const client = useClient()
  const told = toldOffer.use()
  useEffect(() => {
    if (!told || told.problem) return
    const { articleId, summaryId } = told
    const bring = async () => {
      // A message about several new articles names none of them.
      if (!articleId && !summaryId) return client.call('feeds.refresh', {})
      await client.call('push.bring', told)
      const queryKey = articleId
        ? ['articles.get', { id: articleId }]
        : ['summaries.get', { id: summaryId }]
      await queries.invalidateQueries({ queryKey })
    }
    const end = (problem?: Error) => {
      if (toldOffer.get() === told) toldOffer.set(problem ? { ...told, problem } : undefined)
    }
    void bring().then(() => end(), end)
  }, [told, client])
}

/** Whether an article or a summary is on its way. Until then, nobody has to read that it is missing. */
export function useComing(id: string): { isComing: boolean; problem?: Error; again(): void } {
  const told = toldOffer.use()
  const isMeant = told !== undefined && (told.articleId === id || told.summaryId === id)
  return {
    isComing: isMeant && !told.problem,
    problem: isMeant ? told.problem : undefined,
    again: () => toldOffer.set((now) => now && { ...now, problem: undefined }),
  }
}
