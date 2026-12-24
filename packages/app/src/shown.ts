import type { Route } from './route.ts'
import { store } from './store.ts'

interface Shown {
  list: Route
  ids: string[]
  /** When each article was published, which is the order of every list. */
  times?: number[]
}

/** The articles on the screen in their order, so the reader and the keyboard know what comes next. */
export const shown = store<Shown>({ list: { view: 'home' }, ids: [] })

/** The article that was opened last from the list on the screen. */
let last: { list: string; id: string; time?: number } | undefined

const nameOf = ({ view, id }: Route) => `${view} ${id ?? ''}`

export function rememberPlace(list: Route, id: string): void {
  const { ids, times } = shown.get()
  const time = times?.[ids.indexOf(id)]
  const isKnown = last?.id === id && last.list === nameOf(list)
  if (!isKnown || time !== undefined) last = { list: nameOf(list), id, time }
}

/**
 * The article before or after another one. A list that was loaded again may no longer hold the one that is open, for
 * example because it was read. Then its time tells where it was.
 */
export function neighborOf(
  article: string | undefined,
  step: 1 | -1,
  timeOf?: (id: string) => number | undefined,
): string | undefined {
  const { ids, list, times } = shown.get()
  const isHere = last?.list === nameOf(list)
  const from = article ?? (isHere ? last?.id : undefined)
  if (!from) return ids[0]
  const at = ids.indexOf(from)
  if (at >= 0) return ids[at + step]
  const time = (isHere && last?.id === from ? last.time : undefined) ?? timeOf?.(from)
  if (time === undefined || !times?.length) return article ? undefined : ids[0]
  const isNewestFirst = (times[0] ?? 0) >= (times.at(-1) ?? 0)
  const isAfter = (other: number) => (isNewestFirst ? other <= time : other >= time)
  const after = times.findIndex(isAfter)
  if (step > 0) return after < 0 ? undefined : ids[after]
  return after < 0 ? ids.at(-1) : ids[after - 1]
}
