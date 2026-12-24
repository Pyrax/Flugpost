import { queries } from '@flugpost/app/data'
import { neighborOf } from '@flugpost/app/shown'
import type { Article } from '@flugpost/core'
import { navigate, readRoute } from '../app/router.ts'

export { rememberPlace, shown } from '@flugpost/app/shown'

export const neighbor = (step: 1 | -1): string | undefined =>
  neighborOf(
    readRoute().article,
    step,
    (id) => queries.getQueryData<Article>(['articles.get', { id }])?.publishedAt,
  )

export function openNeighbor(step: 1 | -1): boolean {
  const id = neighbor(step)
  if (!id) return false
  const { article, ...list } = readRoute()
  navigate({ ...list, article: id }, { replace: Boolean(article) })
  requestAnimationFrame(() => {
    const rows = [...document.querySelectorAll('.list .row')]
    const at = rows.findIndex((row) => row instanceof HTMLElement && row.dataset.id === id)
    if (at < 0) return
    // What comes after it stays in sight too.
    for (const row of [rows[at + step], rows[at]]) row?.scrollIntoView({ block: 'nearest' })
  })
  return true
}
