import { queries, useClient } from '@flugpost/app/data'
import { useEffect } from 'react'
import { toldOffer } from './arrivals.ts'

/** Fetches what a message of the server was about, after someone has tapped on it. */
export function useTold(): void {
  const client = useClient()
  const told = toldOffer.use()
  useEffect(() => {
    if (!told) return
    void client
      .call('push.bring', told)
      .then(() => queries.invalidateQueries({ queryKey: ['articles.get', { id: told.articleId }] }))
      // The page says itself what is missing.
      .catch(() => {})
      .finally(() => {
        if (toldOffer.get() === told) toldOffer.set(undefined)
      })
  }, [told, client])
}

/** Whether an article is on its way. Until then, nobody has to read that it is missing. */
export const useIsComing = (id: string): boolean => toldOffer.use()?.articleId === id
