import { queries, useClient } from '@flugpost/app/data'
import type { Client } from '@flugpost/core'
import { useEffect } from 'react'
import { type Told, toldOffers } from './arrivals.ts'

const underWay = new WeakSet<Told>()

/** Fetches what a message of the server was about, after someone has tapped on it. */
export function useTold(): void {
  const client = useClient()
  const offers = toldOffers.use()
  useEffect(() => {
    for (const told of offers) {
      if (told.problem || underWay.has(told)) continue
      underWay.add(told)
      const end = (next: Told[]) =>
        toldOffers.set((all) => all.flatMap((one) => (one === told ? next : [one])))
      void bring(client, told).then(
        () => end([]),
        (problem) => end([{ ...told, problem }]),
      )
    }
  }, [offers, client])
}

async function bring(client: Client, { feedId, articleId, summaryId }: Told): Promise<void> {
  // A message about several new articles names none of them.
  if (!articleId && !summaryId) return void (await client.call('feeds.refresh', {}))
  await client.call('push.bring', { feedId, articleId, summaryId })
  const queryKey = articleId
    ? ['articles.get', { id: articleId }]
    : ['summaries.get', { id: summaryId }]
  await queries.invalidateQueries({ queryKey })
}

/** Whether an article or a summary is on its way. Until then, nobody has to read that it is missing. */
export function useComing(id: string): { isComing: boolean; problem?: Error; again(): void } {
  const isMeant = ({ articleId, summaryId }: Told) => articleId === id || summaryId === id
  // Someone may tap on two messages about the same.
  const told = toldOffers.use().findLast(isMeant)
  return {
    isComing: told !== undefined && !told.problem,
    problem: told?.problem,
    again: () =>
      toldOffers.set((all) =>
        all.map((one) => (one === told ? { ...one, problem: undefined } : one)),
      ),
  }
}
