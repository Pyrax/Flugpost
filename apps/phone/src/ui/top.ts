import { useEffect } from 'react'
import { usePlace } from '../router.ts'

const invoke = (id: string, method: string, params = {}, done = {}) =>
  lynx
    .createSelectorQuery()
    .select(`#${id}`)
    .invoke({ method, params, ...done })
    .exec()

/** Nobody wants to watch the way up from further down than this. */
const far = 4000

/** Android calls it an index, and a browser a position. */
const toRow = (id: string, row: number, smooth: boolean) =>
  invoke(id, 'scrollToPosition', { index: row, position: row, smooth })

/** Brings a list back to its first row. */
export const toTop = (id: string) => {
  const up = (from = 0) => {
    if (from > far) toRow(id, 6, false)
    toRow(id, 0, true)
  }
  invoke(
    id,
    'getScrollInfo',
    {},
    { success: (info: { scrollY: number }) => up(info.scrollY), fail: () => up() },
  )
}

/** The same for a page that is not a list. */
export const pageToTop = (id: string) => invoke(id, 'scrollTo', { offset: 0, smooth: true })

const ways = new Map<number, () => void>()

/** What a second tap on the tab of a screen does. */
export function useWayUp(go: () => void): void {
  const { key } = usePlace()
  useEffect(() => {
    ways.set(key, go)
    return () => {
      ways.delete(key)
    }
  }, [key, go])
}

export const goUp = (key: number) => ways.get(key)?.()
