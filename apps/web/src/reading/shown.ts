import { queries } from '@flugpost/app/data'
import { neighborOf } from '@flugpost/app/shown'
import type { Article } from '@flugpost/core'
import { closeLayers, navigate, readRoute } from '../app/router.ts'

/** The one in a list or on Home that has the focus. */
export const focused = (): string | undefined =>
  document.activeElement?.closest<HTMLElement>(':is(.row, .story)[data-id]')?.dataset.id

export const neighbor = (step: 1 | -1): string | undefined =>
  neighborOf(
    readRoute().article ?? focused(),
    step,
    (id) => queries.getQueryData<Article>(['articles.get', { id }])?.publishedAt,
  )

export function openNeighbor(step: 1 | -1): void {
  const id = neighbor(step)
  if (!id) return
  const { article, ...list } = readRoute()
  // The way back from a note belongs to the article that is over.
  closeLayers()
  navigate({ ...list, article: id }, { replace: Boolean(article) })
  requestAnimationFrame(() => {
    const rows = [...document.querySelectorAll('.list .row')]
    const at = rows.findIndex((row) => row instanceof HTMLElement && row.dataset.id === id)
    if (at < 0) return
    // What comes after it stays in sight too.
    for (const row of [rows[at + step], rows[at]]) row?.scrollIntoView({ block: 'nearest' })
  })
}
