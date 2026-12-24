import { pathOf } from '@flugpost/app/route'
import { isHeld, type Notice, type Settings } from '@flugpost/core'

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
  return {
    // A connection may want to hear about new articles although this device does not.
    fresh: due.filter(
      ({ id, kind }) => !told.has(id) && (kind !== 'news' || notifications.enabled),
    ),
    told: new Set(due.map(({ id }) => id)),
  }
}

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

/** On a phone, the app and its work in the background tell about the same notices, but only one of them does. */
export const toldBefore = () => new Set((localStorage.getItem(key) ?? '').split(' '))
export const keepTold = (told: ReadonlySet<string>) =>
  localStorage.setItem(key, [...told].join(' '))
