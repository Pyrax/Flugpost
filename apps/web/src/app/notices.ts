import { pathOf } from '@flugpost/app/route'
import { isHeld, type Notice, type Settings } from '@flugpost/core'

/** As many as the engine lists at once. */
export const most = 30

/** What of these still has to be told, and all that count as told from now on. */
export function sortNotices(
  notices: Notice[],
  { notifications, timeZone }: Pick<Settings, 'notifications' | 'timeZone'>,
  told: ReadonlySet<string>,
): { fresh: Notice[]; told: Set<string> } {
  // What is held at night stays unknown, so it still shows up in the morning.
  const due = notices.filter(
    ({ id, kind }) => told.has(id) || !isHeld(notifications, timeZone, Date.now(), kind),
  )
  const ids = new Set(due.map(({ id }) => id))
  return {
    // A connection may want to hear about new articles although this device does not.
    fresh: due.filter(
      ({ id, kind }) => !told.has(id) && (kind !== 'news' || notifications.enabled),
    ),
    // The list leaves out alerts while someone syncs, also some that the work in the background has told already.
    told: new Set([...[...told].filter((id) => !ids.has(id)), ...ids].slice(-300)),
  }
}

/**
 * Another tab may know a newer one already, so what it wrote stays. Of all that this one remembers, only the list counts,
 * which comes last.
 */
export const addTold = (before: ReadonlySet<string>, told: ReadonlySet<string>) =>
  new Set([...before, ...[...told].slice(-most)].slice(-300))

/** What a notification opens. */
export const placeOf = ({ articleId, summaryId }: Notice): string =>
  pathOf(
    articleId
      ? { view: 'alerts', article: articleId }
      : summaryId
        ? { view: 'summaries', id: summaryId }
        : { view: 'unread' },
  )

const key = 'flugpost:shown-notices'

/**
 * Several tabs of a browser know the same notices, and so do the app on a phone and its work in the background. Only one
 * of them tells.
 */
export const toldBefore = () => new Set((localStorage.getItem(key) ?? '').split(' '))
export const keepTold = (told: ReadonlySet<string>) =>
  localStorage.setItem(key, [...told].join(' '))

/** Tabs hear the same news at the same moment. One after the other, each of them sees what the last one told. */
export function inTurn(tell: () => void) {
  if (!navigator.locks) return tell() // Without https there are none.
  void navigator.locks.request(key, async () => {
    tell()
    // What one tab stores reaches the others a moment later.
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
}
