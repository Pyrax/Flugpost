import { navigate, type Route, readRoute } from '../app/router.ts'
import { store } from '../app/store.ts'

/** The articles on the screen in their order, so the reader and the keyboard know what comes next. */
export const shown = store<{ list: Route; ids: string[] }>({ list: { view: 'home' }, ids: [] })

export function neighbor(step: 1 | -1): string | undefined {
  const { ids } = shown.get()
  const { article } = readRoute()
  if (!article) return ids[0]
  const at = ids.indexOf(article)
  return at < 0 ? undefined : ids[at + step]
}

export function openNeighbor(step: 1 | -1): boolean {
  const id = neighbor(step)
  if (!id) return false
  const { article, ...list } = readRoute()
  navigate({ ...list, article: id }, { replace: Boolean(article) })
  requestAnimationFrame(() =>
    document
      .querySelector(`.row[data-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'nearest' }),
  )
  return true
}
